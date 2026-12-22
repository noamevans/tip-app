-- Marks an evening waiter slot as the closing shift.
alter table public.schedule_slots add column if not exists is_closing boolean not null default false;
