BEGIN;

CREATE FUNCTION public.guard_settlement_balance()
RETURNS trigger
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  previous_at timestamptz;
  cutoff_at timestamptz;
  outstanding_amount numeric;
BEGIN
  -- Un solo bilancio condiviso. La seconda richiesta legge il saldo dopo
  -- il commit della prima, anche se arriva da un altro dispositivo.
  PERFORM pg_advisory_xact_lock(949209, 1);

  SELECT coalesce(max(settled_at), timestamptz '2000-01-01 00:00:00+00')
    INTO previous_at
    FROM public.settlements;

  -- Il timestamp deve riflettere il momento successivo all'attesa del lock.
  cutoff_at := clock_timestamp();

  SELECT abs(coalesce(sum(CASE created_by
    WHEN 'Matteo' THEN amount::numeric
    WHEN 'Elena' THEN -amount::numeric
  END), 0)) / 2
    INTO outstanding_amount
    FROM public.expenses
   WHERE created_at > previous_at AND created_at <= cutoff_at;

  -- Tollera il mezzo centesimo dei due arrotondamenti validi al confine.
  IF new.amount IS NULL OR new.amount <= 0 OR outstanding_amount = 0
     OR abs(new.amount::numeric - outstanding_amount) > 0.005000001 THEN
    RAISE EXCEPTION 'Il bilancio è cambiato. Controlla il saldo prima di confermare.'
      USING ERRCODE = 'PT409';
  END IF;

  new.settled_at := cutoff_at;
  RETURN new;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.guard_settlement_balance() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER guard_settlement_balance
BEFORE INSERT ON public.settlements
FOR EACH ROW EXECUTE FUNCTION public.guard_settlement_balance();

COMMIT;
