BEGIN;

ALTER TABLE public.settlements ADD COLUMN creditor text CHECK (creditor IN ('Matteo','Elena'));
ALTER TABLE public.expenses
  ADD COLUMN settlement_id uuid REFERENCES public.settlements(id) ON DELETE SET NULL,
  ADD COLUMN recorded_at timestamptz;
CREATE INDEX expenses_history ON public.expenses(created_at DESC, id DESC);
CREATE INDEX settlements_history ON public.settlements(settled_at DESC, id DESC);

-- Conserva la vecchia regola per lo storico. L'ora di registrazione
-- originale delle vecchie spese non è ricostruibile.
UPDATE public.expenses e SET settlement_id = (
  SELECT id FROM public.settlements WHERE settled_at >= e.created_at
  ORDER BY settled_at, id LIMIT 1
);
ALTER TABLE public.expenses ALTER COLUMN recorded_at SET DEFAULT now();
UPDATE public.settlements s SET creditor = CASE WHEN d.net > 0 THEN 'Matteo'
  WHEN d.net < 0 THEN 'Elena' END
FROM (SELECT settlement_id, sum(CASE WHEN created_by='Matteo' THEN amount::numeric
  ELSE -amount::numeric END) net FROM public.expenses GROUP BY settlement_id) d
WHERE s.id=d.settlement_id;

-- La nuova RPC serializza i pagamenti e verifica entrambi gli importi.
-- Il vecchio trigger basato solo su created_at escluderebbe gli arretrati.
DROP TRIGGER IF EXISTS guard_settlement_balance ON public.settlements;
DROP POLICY device_insert ON public.settlements;
REVOKE INSERT ON public.settlements FROM anon, authenticated;
ALTER POLICY device_insert ON public.expenses WITH CHECK (
  public.is_authorized_device() AND settlement_id IS NULL
);

-- Una spesa chiusa può cambiare descrizione o data, ma resta associata
-- al pagamento finché non viene annullato.
CREATE FUNCTION public.guard_closed_expense() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF OLD.settlement_id IS NOT NULL AND
    (TG_OP='DELETE' OR NEW.amount IS DISTINCT FROM OLD.amount) THEN
    RAISE EXCEPTION 'Spesa già saldata. Annulla prima il conguaglio o registra la differenza.';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_closed BEFORE UPDATE OR DELETE ON public.expenses
FOR EACH ROW EXECUTE FUNCTION public.guard_closed_expense();

CREATE FUNCTION public.household_page(p_page integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_authorized_device() THEN RAISE EXCEPTION 'Dispositivo non autorizzato'; END IF;
  RETURN (
    WITH items AS (
      SELECT *, to_char(created_at AT TIME ZONE 'Europe/Rome','YYYY-MM') AS month,
        amount::numeric AS cost FROM public.expenses
    ), totals AS (
      SELECT count(*) n, coalesce(sum(cost),0) total,
        coalesce(sum(cost) FILTER (WHERE settlement_id IS NULL AND created_at <= now() AND created_by='Matteo'),0) matteo,
        coalesce(sum(cost) FILTER (WHERE settlement_id IS NULL AND created_at <= now() AND created_by='Elena'),0) elena,
        min(month) first_month FROM items
    )
    SELECT jsonb_build_object(
      'count', n, 'total', total, 'matteo', matteo, 'elena', elena,
      'diff', round((matteo-elena)/2,2), 'firstMonth', first_month,
      'monthly', (SELECT jsonb_object_agg(month,subtotal) FROM
        (SELECT month,sum(cost) subtotal FROM items GROUP BY month) m),
      'categories', (SELECT jsonb_object_agg(category,subtotal) FROM
        (SELECT category,sum(cost) subtotal FROM items GROUP BY category) c),
      'expenses', coalesce((SELECT jsonb_agg(e ORDER BY created_at DESC,id DESC) FROM
        (SELECT * FROM public.expenses ORDER BY created_at DESC,id DESC LIMIT 50 OFFSET p_page*50) e),'[]'),
      'settlements', coalesce((SELECT jsonb_agg(s ORDER BY settled_at DESC,id DESC) FROM
        (SELECT * FROM public.settlements ORDER BY settled_at DESC,id DESC LIMIT 5) s),'[]')
    ) FROM totals
  );
END $$;

CREATE FUNCTION public.settle_household(p_user text,p_matteo numeric,p_elena numeric,p_last uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  m numeric;
  e numeric;
  new_id uuid;
  cutoff timestamptz;
BEGIN
  IF NOT public.is_authorized_device() THEN RAISE EXCEPTION 'Dispositivo non autorizzato'; END IF;
  -- Due persone, una sola chiusura alla volta. Le nuove spese in attesa
  -- del lock resteranno aperte indipendentemente dal loro timestamp.
  LOCK TABLE public.expenses, public.settlements IN SHARE ROW EXCLUSIVE MODE;
  cutoff := clock_timestamp();
  SELECT coalesce(sum(amount::numeric) FILTER (WHERE created_by='Matteo'),0),
         coalesce(sum(amount::numeric) FILTER (WHERE created_by='Elena'),0)
    INTO m,e FROM public.expenses WHERE settlement_id IS NULL AND created_at <= cutoff;
  IF m IS DISTINCT FROM p_matteo OR e IS DISTINCT FROM p_elena OR round(abs(m-e)/2,2)=0
     OR p_last IS DISTINCT FROM (SELECT id FROM public.settlements ORDER BY settled_at DESC,id DESC LIMIT 1)
  THEN RAISE EXCEPTION 'Il bilancio è cambiato. Controlla il saldo aggiornato.'; END IF;
  INSERT INTO public.settlements(amount,settled_by,creditor,settled_at)
    VALUES(round(abs(m-e)/2,2),p_user,CASE WHEN m>e THEN 'Matteo' ELSE 'Elena' END,cutoff)
    RETURNING id INTO new_id;
  UPDATE public.expenses SET settlement_id=new_id WHERE settlement_id IS NULL AND created_at <= cutoff;
  RETURN new_id;
END $$;

CREATE OR REPLACE FUNCTION public.delete_settlement(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_authorized_device() THEN RAISE EXCEPTION 'Dispositivo non autorizzato'; END IF;
  LOCK TABLE public.expenses, public.settlements IN SHARE ROW EXCLUSIVE MODE;
  IF p_id IS NULL OR p_id IS DISTINCT FROM
    (SELECT id FROM public.settlements ORDER BY settled_at DESC,id DESC LIMIT 1)
  THEN RAISE EXCEPTION 'Puoi annullare solo l’ultimo conguaglio.'; END IF;
  PERFORM public.assert_mutation_budget();
  INSERT INTO public.settlements_archive(action,id,amount,settled_at,settled_by)
    SELECT 'delete',id,amount,settled_at,settled_by FROM public.settlements WHERE id=p_id;
  DELETE FROM public.settlements WHERE id=p_id;
END $$;

REVOKE ALL ON FUNCTION public.household_page(integer),public.settle_household(text,numeric,numeric,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.household_page(integer),public.settle_household(text,numeric,numeric,uuid) TO anon,authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
