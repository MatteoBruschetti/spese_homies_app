BEGIN;
ALTER TABLE public.expenses_archive ADD COLUMN restored_at timestamptz,
  ADD COLUMN recorded_at timestamptz;
CREATE INDEX expenses_deleted ON public.expenses_archive(id, archived_at DESC)
  WHERE action = 'delete';

-- Lo stesso UUID identifica tutti i tentativi della stessa bozza.
CREATE FUNCTION public.save_expense(p_id uuid, p_amount double precision, p_category text,
  p_user text, p_notes text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  existing public.expenses;
BEGIN
  IF NOT public.is_authorized_device() THEN RAISE EXCEPTION 'Dispositivo non autorizzato'; END IF;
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

CREATE FUNCTION public.trash_expense(p_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  ticket uuid;
BEGIN
  IF NOT public.is_authorized_device() THEN RAISE EXCEPTION 'Dispositivo non autorizzato'; END IF;
  PERFORM public.assert_mutation_budget();
  -- Archivia esattamente la versione rimossa. Il trigger protegge le spese saldate.
  WITH removed AS (DELETE FROM public.expenses WHERE id=p_id RETURNING *)
  INSERT INTO public.expenses_archive(action,id,amount,category,created_by,created_at,notes,recorded_at)
    SELECT 'delete',id,amount,category,created_by,created_at,notes,recorded_at FROM removed
    RETURNING archive_id INTO ticket;
  IF NOT FOUND THEN RAISE EXCEPTION 'Spesa non più disponibile'; END IF;
  RETURN ticket;
END $$;

CREATE OR REPLACE FUNCTION public.delete_expense(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.trash_expense(p_id);
END $$;

CREATE FUNCTION public.expense_trash() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_authorized_device() THEN RAISE EXCEPTION 'Dispositivo non autorizzato'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(d ORDER BY archived_at DESC),'[]') FROM (
    SELECT DISTINCT ON (a.id) a.archive_id,a.archived_at,a.created_at,a.amount,a.category,a.notes,a.created_by
      FROM public.expenses_archive a
      WHERE a.action='delete' AND a.restored_at IS NULL
        AND a.archived_at > now()-interval '30 days'
        AND NOT EXISTS (SELECT FROM public.expenses e WHERE e.id=a.id)
      ORDER BY a.id,a.archived_at DESC,a.archive_id DESC
  ) d);
END $$;

CREATE FUNCTION public.restore_expense(p_archive_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  item public.expenses_archive;
BEGIN
  IF NOT public.is_authorized_device() THEN RAISE EXCEPTION 'Dispositivo non autorizzato'; END IF;
  LOCK TABLE public.expenses IN SHARE ROW EXCLUSIVE MODE;
  SELECT * INTO item FROM public.expenses_archive WHERE archive_id=p_archive_id
    AND action='delete' AND restored_at IS NULL AND archived_at > now()-interval '30 days';
  IF NOT FOUND OR EXISTS (SELECT FROM public.expenses_archive a
    WHERE a.id=item.id AND a.action='delete' AND (a.archived_at,a.archive_id)>(item.archived_at,item.archive_id))
    OR EXISTS (SELECT FROM public.expenses WHERE id=item.id) THEN
    RAISE EXCEPTION 'Spesa già ripristinata o non più disponibile';
  END IF;
  -- Riapre la spesa nel bilancio corrente senza riscrivere i conguagli passati.
  INSERT INTO public.expenses(id,amount,category,created_by,created_at,notes,recorded_at)
    VALUES(item.id,item.amount,item.category,item.created_by,item.created_at,item.notes,item.recorded_at);
  UPDATE public.expenses_archive SET restored_at=clock_timestamp() WHERE archive_id=p_archive_id;
  RETURN item.id;
END $$;

REVOKE ALL ON FUNCTION public.save_expense(uuid,double precision,text,text,text),
  public.trash_expense(uuid),public.expense_trash(),public.restore_expense(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.save_expense(uuid,double precision,text,text,text),
  public.trash_expense(uuid),public.expense_trash(),public.restore_expense(uuid) TO anon,authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
