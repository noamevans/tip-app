alter table public.workers add column if not exists job_role text not null default 'waiter' check (job_role in ('waiter','bartender'));
alter table public.workers add column if not exists is_intern boolean not null default true;

create table if not exists public.schedule_slots (
  id uuid primary key default gen_random_uuid(),
  shift_date date not null,
  period text not null check (period in ('morning','evening')),
  role text not null check (role in ('bartender','waiter','runner','intern')),
  starts_at time not null,
  worker_id uuid references public.workers(id) on delete set null,
  published boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists schedule_slots_date_idx on public.schedule_slots (shift_date, period);

create table if not exists public.schedule_availability (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.workers(id) on delete cascade,
  shift_date date not null,
  period text not null check (period in ('morning','evening')),
  status text not null check (status in ('available','unavailable')),
  updated_at timestamptz not null default now(),
  unique (worker_id, shift_date, period)
);

alter table public.schedule_slots enable row level security;
alter table public.schedule_availability enable row level security;
grant select, insert, update, delete on public.schedule_slots to authenticated;
grant select, insert, update, delete on public.schedule_availability to authenticated;

drop policy if exists "Managers manage schedule slots" on public.schedule_slots;
create policy "Managers manage schedule slots" on public.schedule_slots for all to authenticated
using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'manager'))
with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'manager'));
drop policy if exists "Workers read published schedule" on public.schedule_slots;
create policy "Workers read published schedule" on public.schedule_slots for select to authenticated
using (published and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'worker'));

drop policy if exists "Workers manage own availability" on public.schedule_availability;
create policy "Workers manage own availability" on public.schedule_availability for all to authenticated
using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.worker_id = schedule_availability.worker_id))
with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.worker_id = schedule_availability.worker_id));
drop policy if exists "Managers read availability" on public.schedule_availability;
create policy "Managers read availability" on public.schedule_availability for select to authenticated
using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'manager'));
