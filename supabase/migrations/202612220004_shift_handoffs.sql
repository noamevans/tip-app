-- Shift handoffs: a worker offers one of their published shifts; another eligible worker can take it.
-- Keyed by shift details (not slot id) because managers re-save a week by deleting and re-inserting its slots.
create table if not exists public.schedule_handoffs (
  id uuid primary key default gen_random_uuid(),
  shift_date date not null,
  period text not null check (period in ('morning','evening')),
  role text not null check (role in ('bartender','waiter','runner','intern')),
  starts_at time not null,
  from_worker_id uuid not null references public.workers(id) on delete cascade,
  to_worker_id uuid references public.workers(id) on delete set null,
  status text not null default 'open' check (status in ('open','taken','cancelled')),
  created_at timestamptz not null default now(),
  taken_at timestamptz
);
create unique index if not exists schedule_handoffs_one_open_idx
  on public.schedule_handoffs (from_worker_id, shift_date, period) where status = 'open';
create index if not exists schedule_handoffs_date_idx on public.schedule_handoffs (shift_date) where status = 'open';

alter table public.schedule_handoffs enable row level security;
grant select, insert, update on public.schedule_handoffs to authenticated;

drop policy if exists "Staff read handoffs" on public.schedule_handoffs;
create policy "Staff read handoffs" on public.schedule_handoffs for select to authenticated
using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('worker','manager')));

drop policy if exists "Workers offer own published shifts" on public.schedule_handoffs;
create policy "Workers offer own published shifts" on public.schedule_handoffs for insert to authenticated
with check (
  status = 'open' and to_worker_id is null and shift_date >= current_date
  and exists (select 1 from public.profiles p where p.id = auth.uid() and p.worker_id = schedule_handoffs.from_worker_id)
  and exists (
    select 1 from public.schedule_slots s
    where s.published and s.shift_date = schedule_handoffs.shift_date and s.period = schedule_handoffs.period
      and s.role = schedule_handoffs.role and s.starts_at = schedule_handoffs.starts_at
      and s.worker_id = schedule_handoffs.from_worker_id
  )
);

drop policy if exists "Workers cancel own handoffs" on public.schedule_handoffs;
create policy "Workers cancel own handoffs" on public.schedule_handoffs for update to authenticated
using (status = 'open' and exists (select 1 from public.profiles p where p.id = auth.uid() and p.worker_id = schedule_handoffs.from_worker_id))
with check (status = 'cancelled' and to_worker_id is null);

drop policy if exists "Managers manage handoffs" on public.schedule_handoffs;
create policy "Managers manage handoffs" on public.schedule_handoffs for all to authenticated
using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'manager'))
with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'manager'));

-- Taking a shift reassigns a schedule slot, which workers can't do directly, so it runs as a checked definer function.
create or replace function public.claim_shift_handoff(handoff_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  h public.schedule_handoffs%rowtype;
  me uuid;
  w public.workers%rowtype;
  slot_id uuid;
begin
  select p.worker_id into me from public.profiles p where p.id = auth.uid() and p.role in ('worker','manager');
  if me is null then raise exception 'לא נמצא עובד מקושר לחשבון'; end if;

  select * into h from public.schedule_handoffs where id = handoff_id for update;
  if not found or h.status <> 'open' then raise exception 'המשמרת כבר לא זמינה להעברה'; end if;
  if h.from_worker_id = me then raise exception 'אי אפשר לקחת משמרת של עצמך'; end if;
  if h.shift_date < current_date then raise exception 'המשמרת כבר עברה'; end if;

  select * into w from public.workers where id = me;
  if not (
    (h.role = 'bartender' and w.job_role = 'bartender')
    or (h.role = 'waiter' and coalesce(w.job_role, 'waiter') = 'waiter')
    or (h.role = 'intern' and w.is_intern)
    or (h.role = 'runner' and w.job_role <> 'manager')
  ) then raise exception 'התפקיד שלך לא מתאים למשמרת הזו'; end if;

  if exists (select 1 from public.schedule_slots s where s.shift_date = h.shift_date and s.period = h.period and s.worker_id = me) then
    raise exception 'כבר שובצת למשמרת הזו';
  end if;

  select s.id into slot_id from public.schedule_slots s
  where s.published and s.shift_date = h.shift_date and s.period = h.period and s.role = h.role
    and s.starts_at = h.starts_at and s.worker_id = h.from_worker_id
  limit 1 for update;
  if slot_id is null then
    raise exception 'המשמרת השתנתה בסידור ולא ניתן להעביר אותה';
  end if;

  update public.schedule_slots set worker_id = me where id = slot_id;
  update public.schedule_handoffs set status = 'taken', to_worker_id = me, taken_at = now() where id = h.id;
end;
$$;
revoke all on function public.claim_shift_handoff(uuid) from public, anon;
grant execute on function public.claim_shift_handoff(uuid) to authenticated;
