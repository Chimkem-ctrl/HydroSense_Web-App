alter table public.tanks
  add column monitoring_start_date date,
  add column monitoring_end_date date,
  add constraint tanks_monitoring_period_valid check (
    (monitoring_start_date is null and monitoring_end_date is null)
    or (monitoring_start_date is not null and monitoring_end_date is not null and monitoring_end_date >= monitoring_start_date)
  );
