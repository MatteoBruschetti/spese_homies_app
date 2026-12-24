BEGIN;

-- Il saldo usa solo le spese ancora aperte, anche dopo anni di conguagli.
CREATE INDEX expenses_open_by_date ON public.expenses(created_at)
  INCLUDE (amount,created_by) WHERE settlement_id IS NULL;

CREATE FUNCTION public.household_balance() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_authorized_device() THEN RAISE EXCEPTION 'Dispositivo non autorizzato'; END IF;
  RETURN (
    SELECT jsonb_build_object('matteo',m,'elena',e,'diff',round((m-e)/2,2),
      'settlements',coalesce((SELECT jsonb_agg(s ORDER BY settled_at DESC,id DESC)
        FROM (SELECT * FROM public.settlements ORDER BY settled_at DESC,id DESC LIMIT 5) s),'[]'))
    FROM (
      SELECT coalesce(sum(amount) FILTER (WHERE created_by='Matteo'),0) m,
             coalesce(sum(amount) FILTER (WHERE created_by='Elena'),0) e
      FROM public.expenses WHERE settlement_id IS NULL AND created_at <= now()
    ) paid
  );
END $$;

-- Aggregazioni in una scansione, senza caricare le note nei gruppi.
-- Mantiene la risposta precedente per i telefoni ancora sulla vecchia versione.
CREATE OR REPLACE FUNCTION public.household_page(p_page integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_authorized_device() THEN RAISE EXCEPTION 'Dispositivo non autorizzato'; END IF;
  RETURN (
    WITH subtotals AS (
      SELECT month, category, count(*) n, sum(amount) total
      FROM (SELECT to_char(created_at AT TIME ZONE 'Europe/Rome','YYYY-MM') AS month,
                   category,amount FROM public.expenses) items
      GROUP BY GROUPING SETS ((month),(category))
    )
    SELECT public.household_balance() || jsonb_build_object(
      'count',coalesce(sum(n) FILTER (WHERE month IS NOT NULL),0),
      'total',coalesce(sum(total) FILTER (WHERE month IS NOT NULL),0),
      'firstMonth',min(month),
      'monthly',coalesce(jsonb_object_agg(month,total) FILTER (WHERE month IS NOT NULL),'{}'),
      'categories',coalesce(jsonb_object_agg(category,total) FILTER (WHERE category IS NOT NULL),'{}'),
      'expenses',coalesce((SELECT jsonb_agg(e ORDER BY created_at DESC,id DESC)
        FROM (SELECT * FROM public.expenses ORDER BY created_at DESC,id DESC
              LIMIT 50 OFFSET p_page*50) e),'[]')
    ) FROM subtotals
  );
END $$;

-- Lettura unica e consistente, senza il limite di righe di PostgREST.
CREATE FUNCTION public.export_history() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_authorized_device() THEN RAISE EXCEPTION 'Dispositivo non autorizzato'; END IF;
  RETURN (
    SELECT jsonb_build_object('count',count(*),'rows',
      coalesce(jsonb_agg(t ORDER BY event_at DESC,id DESC),'[]'))
    FROM (
      SELECT id, 'Spesa' AS kind, created_at AS event_at, amount, created_by AS person,
        category, notes, settlement_id, null::text AS creditor FROM public.expenses
      UNION ALL
      SELECT id, 'Conguaglio', settled_at, amount, settled_by, null, null, null, creditor
        FROM public.settlements
    ) t
  );
END $$;

CREATE FUNCTION public.database_usage_bytes() RETURNS bigint
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_authorized_device() THEN RAISE EXCEPTION 'Dispositivo non autorizzato'; END IF;
  RETURN (SELECT sum(pg_database_size(datname))::bigint FROM pg_database);
END $$;

REVOKE ALL ON FUNCTION public.household_balance(), public.export_history(),
  public.database_usage_bytes() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.household_balance(), public.export_history(),
  public.database_usage_bytes() TO anon,authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
