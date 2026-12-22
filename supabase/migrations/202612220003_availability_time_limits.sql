alter table public.schedule_availability
  add column if not exists available_from time,
  add column if not exists available_until time;

alter table public.schedule_availability
  drop constraint if exists schedule_availability_time_order_check;
alter table public.schedule_availability
  add constraint schedule_availability_time_order_check
  check (available_from is null or available_until is null or available_from < available_until);
