-- Un mese anticipato = una quota di Elena. Nessuna modifica alle spese esistenti.
begin;
create table public.rent_advances (
  month_start date primary key check (
    month_start >= date '2027-01-01' and extract(day from month_start) = 1
  ),
  recorded_at timestamptz not null default now()
);
alter table public.rent_advances enable row level security;
revoke all on public.rent_advances from public, anon, authenticated;
grant select, insert(month_start), delete on public.rent_advances to anon, authenticated;

create policy read_advances on public.rent_advances for select to anon, authenticated
  using (public.is_authorized_device());
-- Dopo l'inizio del mese, la quota entra nel normale ciclo dei conguagli.
create policy add_future on public.rent_advances for insert to anon, authenticated
  with check (public.is_authorized_device() and month_start > (now() at time zone 'Europe/Rome')::date);
create policy undo_future on public.rent_advances for delete to anon, authenticated
  using (public.is_authorized_device() and month_start > (now() at time zone 'Europe/Rome')::date);

-- Memorizza i riferimenti una volta sola. Non modifica le tre spese saldate.
create table public.rent_sources (id uuid primary key);
alter table public.rent_sources enable row level security;
revoke all on public.rent_sources from public, anon, authenticated;
insert into public.rent_sources
select id from public.expenses where category='Casa' and settlement_id is not null and (
  (amount=1800 and created_at='2026-02-15 12:00Z' and notes='Affitto da febbraio fino a luglio')
  or (amount=3000 and created_at='2026-07-03 16:34:14.434173Z' and notes='Da agosto a dicembre (5 mesi)')
);
do $$ begin
  if (select count(*) from public.rent_sources) not in (0,3) then
    raise exception 'Copertura iniziale incompleta';
  end if;
end $$;

-- Vista interna per pagina, statistiche ed esportazione. Nessuna scrittura periodica.
create view public.rent_history with (security_invoker=true) as
select id, amount, category, created_by, created_at, notes, settlement_id, revision, false as automatic
from public.expenses e where not exists (select from public.rent_sources r where r.id=e.id)
union all
select key.id, 600::numeric, 'Casa', 'Matteo', m at time zone 'Europe/Rome', 'Affitto',
  (select s.id from public.settlements s where s.settled_at >=
    (case when m < timestamp '2027-01-01' then timestamp '2026-12-01' else m end at time zone 'Europe/Rome')
    order by s.settled_at,s.id limit 1),
  key.id, true
from generate_series(timestamp '2026-02-01', now() at time zone 'Europe/Rome', interval '1 month') m
cross join lateral (select ('00000000-0000-0000-0000-000000'||to_char(m,'YYYYMM'))::uuid id) key
where exists (select from public.rent_sources);
revoke all on public.rent_history from public,anon,authenticated;

-- Le mensilità scoperte si riaprono anche in caso di annullamento del saldo.
create function public.open_rent(at_time timestamptz) returns numeric
language sql stable set search_path='' as $$
  select count(*) * 600::numeric
  from generate_series(timestamp '2027-01-01', at_time at time zone 'Europe/Rome', interval '1 month') m
  where exists (select from public.rent_sources)
    and (m at time zone 'Europe/Rome') > coalesce((select max(settled_at) from public.settlements),'-infinity')
    and not exists (select from public.rent_advances where month_start=m::date)
$$;
revoke all on function public.open_rent(timestamptz) from public,anon,authenticated;

create function public.rent_balance() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.is_authorized_device() then raise exception 'Dispositivo non autorizzato'; end if;
  return public.household_balance() || jsonb_build_object(
    'rentMonth',date_trunc('month',now() at time zone 'Europe/Rome')::date,
    'prepaid',coalesce((select jsonb_agg(month_start order by month_start) from public.rent_advances),'[]'));
end $$;
revoke all on function public.rent_balance() from public;
grant execute on function public.rent_balance() to anon,authenticated;

CREATE OR REPLACE FUNCTION public.household_balance() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_authorized_device() THEN RAISE EXCEPTION 'Dispositivo non autorizzato'; END IF;
  RETURN (
    SELECT jsonb_build_object('matteo',m,'elena',e,'diff',round((m-e)/2,2),
      'settlements',coalesce((SELECT jsonb_agg(s ORDER BY settled_at DESC,id DESC)
        FROM (SELECT * FROM public.settlements ORDER BY settled_at DESC,id DESC LIMIT 5) s),'[]'))
    FROM (
      SELECT coalesce(sum(amount) FILTER (WHERE created_by='Matteo'),0) + public.open_rent(now()) m,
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
                   category,amount FROM public.rent_history) items
      GROUP BY GROUPING SETS ((month),(category))
    )
    SELECT public.household_balance() || jsonb_build_object(
      'count',coalesce(sum(n) FILTER (WHERE month IS NOT NULL),0),
      'total',coalesce(sum(total) FILTER (WHERE month IS NOT NULL),0),
      'firstMonth',min(month),
      'monthly',coalesce(jsonb_object_agg(month,total) FILTER (WHERE month IS NOT NULL),'{}'),
      'categories',coalesce(jsonb_object_agg(category,total) FILTER (WHERE category IS NOT NULL),'{}'),
      'expenses',coalesce((SELECT jsonb_agg(e ORDER BY created_at DESC,id DESC)
        FROM (SELECT * FROM public.rent_history ORDER BY created_at DESC,id DESC
              LIMIT 50 OFFSET p_page*50) e),'[]')
    ) FROM subtotals
  );
END $$;

-- Lettura unica e consistente, senza il limite di righe di PostgREST.
CREATE OR REPLACE FUNCTION public.export_history() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_authorized_device() THEN RAISE EXCEPTION 'Dispositivo non autorizzato'; END IF;
  RETURN (
    SELECT jsonb_build_object('count',count(*),'rows',
      coalesce(jsonb_agg(t ORDER BY event_at DESC,id DESC),'[]'))
    FROM (
      SELECT id, 'Spesa' AS kind, created_at AS event_at, amount, created_by AS person,
        category, notes, settlement_id, null::text AS creditor FROM public.rent_history
      UNION ALL
      SELECT id, 'Conguaglio', settled_at, amount, settled_by, null, null, null, creditor
        FROM public.settlements
    ) t
  );
END $$;

CREATE OR REPLACE FUNCTION public.settle_household(p_user text,p_matteo numeric,p_elena numeric,p_last uuid)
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
  LOCK TABLE public.rent_advances IN SHARE MODE;
  cutoff := clock_timestamp();
  SELECT coalesce(sum(amount::numeric) FILTER (WHERE created_by='Matteo'),0),
         coalesce(sum(amount::numeric) FILTER (WHERE created_by='Elena'),0)
    INTO m,e FROM public.expenses WHERE settlement_id IS NULL AND created_at <= cutoff;
  m := m + public.open_rent(cutoff);
  IF m IS DISTINCT FROM p_matteo OR e IS DISTINCT FROM p_elena OR round(abs(m-e)/2,2)=0
     OR p_last IS DISTINCT FROM (SELECT id FROM public.settlements ORDER BY settled_at DESC,id DESC LIMIT 1)
  THEN RAISE EXCEPTION 'Il bilancio è cambiato. Controlla il saldo aggiornato.'; END IF;
  INSERT INTO public.settlements(amount,settled_by,creditor,settled_at)
    VALUES(round(abs(m-e)/2,2),p_user,CASE WHEN m>e THEN 'Matteo' ELSE 'Elena' END,cutoff)
    RETURNING id INTO new_id;
  UPDATE public.expenses SET settlement_id=new_id WHERE settlement_id IS NULL AND created_at <= cutoff;
  RETURN new_id;
END $$;

NOTIFY pgrst,'reload schema';
COMMIT;
