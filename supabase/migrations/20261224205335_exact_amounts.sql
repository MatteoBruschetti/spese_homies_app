BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE public.expenses, public.settlements, public.expenses_archive,
  public.settlements_archive IN ACCESS EXCLUSIVE MODE;

-- Ferma la migrazione se la conversione cambierebbe anche un solo importo.
DO $$
DECLARE
  t regclass;
  unsafe boolean;
BEGIN
  FOREACH t IN ARRAY ARRAY['public.expenses'::regclass,'public.settlements'::regclass,
    'public.expenses_archive'::regclass,'public.settlements_archive'::regclass]
  LOOP
    EXECUTE format('SELECT EXISTS (SELECT FROM %s WHERE amount IS DISTINCT FROM
      (amount::numeric(12,2))::double precision)', t) INTO unsafe;
    IF unsafe THEN RAISE EXCEPTION 'Verificare i centesimi in %',t; END IF;
    EXECUTE format('ALTER TABLE %s ALTER COLUMN amount TYPE numeric(12,2)
      USING amount::numeric(12,2)',t);
  END LOOP;
END $$;

-- Anche un ripristino, un saldo o un annullamento invalidano le vecchie copie.
ALTER TABLE public.expenses ADD COLUMN revision uuid NOT NULL DEFAULT gen_random_uuid();
CREATE FUNCTION public.bump_expense_revision() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.revision := gen_random_uuid();
  RETURN NEW;
END $$;
CREATE TRIGGER bump_expense_revision BEFORE UPDATE ON public.expenses
  FOR EACH ROW EXECUTE FUNCTION public.bump_expense_revision();

-- Evita che un inserimento diretto arrotondi prima della validazione.
DROP POLICY device_insert ON public.expenses;
REVOKE INSERT ON public.expenses FROM anon, authenticated;
DROP FUNCTION public.save_expense(uuid,double precision,text,text,text);
DROP FUNCTION public.update_expense(uuid,double precision,text,timestamptz,text);
DROP FUNCTION public.delete_expense(uuid);
DROP FUNCTION public.trash_expense(uuid);

CREATE FUNCTION public.check_expense_amount(value numeric) RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF value IS NULL OR value <= 0 OR value > 100000 OR value <> round(value,2) THEN
    RAISE EXCEPTION 'Importo non valido. Usa al massimo due decimali.' USING ERRCODE='22003';
  END IF;
END $$;

CREATE FUNCTION public.save_expense(p_id uuid, p_amount numeric, p_category text,
  p_user text, p_notes text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  existing public.expenses;
BEGIN
  IF NOT public.is_authorized_device() THEN RAISE EXCEPTION 'Dispositivo non autorizzato'; END IF;
  PERFORM public.check_expense_amount(p_amount);
  LOCK TABLE public.expenses IN SHARE ROW EXCLUSIVE MODE;
  SELECT * INTO existing FROM public.expenses WHERE id=p_id;
  IF FOUND THEN
    IF (existing.amount,existing.category,existing.created_by,existing.notes)
      IS DISTINCT FROM (p_amount,p_category,p_user,p_notes) THEN
      RAISE EXCEPTION 'Spesa già registrata con dati diversi. Controlla lo storico.';
    END IF;
    RETURN p_id;
  END IF;
  IF EXISTS (SELECT FROM public.expenses_archive WHERE id=p_id AND action='delete') THEN
    RAISE EXCEPTION 'Spesa già eliminata. Controlla il cestino.';
  END IF;
  INSERT INTO public.expenses(id,amount,category,created_by,notes)
    VALUES(p_id,p_amount,p_category,p_user,p_notes);
  RETURN p_id;
END $$;

-- Il lock resta fino al commit. Una seconda richiesta attende e poi controlla
-- la versione aggiornata prima di archiviare, modificare o eliminare.
CREATE FUNCTION public.lock_expense(p_id uuid,p_revision uuid) RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NOT public.is_authorized_device() THEN RAISE EXCEPTION 'Dispositivo non autorizzato'; END IF;
  PERFORM 1 FROM public.expenses WHERE id=p_id AND revision=p_revision FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Spesa cambiata o non più disponibile. Riaprila dallo storico aggiornato.'
      USING ERRCODE='PT409';
  END IF;
  PERFORM public.assert_mutation_budget();
END $$;

CREATE FUNCTION public.update_expense(p_id uuid,p_revision uuid,p_amount numeric,
  p_category text,p_created_at timestamptz,p_notes text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.lock_expense(p_id,p_revision);
  PERFORM public.check_expense_amount(p_amount);
  INSERT INTO public.expenses_archive(action,id,amount,category,created_by,created_at,notes,recorded_at)
    SELECT 'update',id,amount,category,created_by,created_at,notes,recorded_at
    FROM public.expenses WHERE id=p_id;
  UPDATE public.expenses SET amount=p_amount,category=p_category,created_at=p_created_at,notes=p_notes
    WHERE id=p_id;
END $$;

CREATE FUNCTION public.trash_expense(p_id uuid,p_revision uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  ticket uuid;
BEGIN
  PERFORM public.lock_expense(p_id,p_revision);
  WITH removed AS (DELETE FROM public.expenses WHERE id=p_id RETURNING *)
  INSERT INTO public.expenses_archive(action,id,amount,category,created_by,created_at,notes,recorded_at)
    SELECT 'delete',id,amount,category,created_by,created_at,notes,recorded_at FROM removed
    RETURNING archive_id INTO ticket;
  RETURN ticket;
END $$;

REVOKE ALL ON FUNCTION public.lock_expense(uuid,uuid),public.check_expense_amount(numeric),
  public.bump_expense_revision() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.save_expense(uuid,numeric,text,text,text),
  public.update_expense(uuid,uuid,numeric,text,timestamptz,text),public.trash_expense(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.save_expense(uuid,numeric,text,text,text),
  public.update_expense(uuid,uuid,numeric,text,timestamptz,text),public.trash_expense(uuid,uuid) TO anon,authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
