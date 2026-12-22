alter table public.workers drop constraint if exists workers_job_role_check;
alter table public.workers add constraint workers_job_role_check check (job_role in ('waiter','bartender','manager'));
