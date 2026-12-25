BEGIN;

CREATE TABLE public.device_activity (
  event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  happened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  device_id uuid,
  device_label text,
  entity text NOT NULL,
  record_id uuid NOT NULL,
  action text NOT NULL
);
ALTER TABLE public.device_activity ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.device_activity FROM PUBLIC, anon, authenticated;
CREATE INDEX device_activity_inserts ON public.device_activity(device_id,entity,happened_at)
  WHERE action='insert';

CREATE FUNCTION public.log_device_activity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid;
  label_at_time text;
  event_action text := lower(TG_OP);
  target_id uuid;
  max_inserts integer;
BEGIN
  IF public.device_token() IS NOT NULL THEN
    SELECT id,label INTO actor,label_at_time FROM public.devices
      WHERE token_hash=public.device_token_hash() AND revoked_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Dispositivo non autorizzato'; END IF;
  END IF;

  target_id := CASE WHEN TG_OP='DELETE' THEN OLD.id ELSE NEW.id END;
  IF TG_TABLE_NAME='expenses' THEN
    IF TG_OP='INSERT' AND EXISTS (
      SELECT FROM public.expenses_archive WHERE id=target_id AND action='delete' AND restored_at IS NULL
    ) THEN
      event_action := 'restore';
    ELSIF TG_OP='UPDATE' AND NEW.settlement_id IS DISTINCT FROM OLD.settlement_id THEN
      event_action := CASE WHEN NEW.settlement_id IS NULL THEN 'reopen' ELSE 'settle' END;
    END IF;
  END IF;

  -- Le RPC di inserimento serializzano già le scritture con un lock su expenses.
  -- Un retry con lo stesso ID non genera un secondo INSERT.
  IF actor IS NOT NULL AND event_action='insert' THEN
    max_inserts := CASE WHEN TG_TABLE_NAME='expenses' THEN 30 ELSE 10 END;
    IF (SELECT count(*) FROM public.device_activity
        WHERE device_id=actor AND entity=TG_TABLE_NAME AND action='insert'
          AND happened_at > statement_timestamp() - interval '10 minutes') >= max_inserts THEN
      RAISE EXCEPTION 'Limite di % inserimenti in 10 minuti su questo dispositivo. Riprova tra qualche minuto.', max_inserts
        USING ERRCODE='PT429';
    END IF;
  END IF;

  INSERT INTO public.device_activity(device_id,device_label,entity,record_id,action)
    VALUES(actor,label_at_time,TG_TABLE_NAME,target_id,event_action);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.log_device_activity() FROM PUBLIC,anon,authenticated;

CREATE TRIGGER log_expense_activity AFTER INSERT OR UPDATE OR DELETE ON public.expenses
  FOR EACH ROW EXECUTE FUNCTION public.log_device_activity();
CREATE TRIGGER log_settlement_activity AFTER INSERT OR UPDATE OR DELETE ON public.settlements
  FOR EACH ROW EXECUTE FUNCTION public.log_device_activity();
COMMIT;
