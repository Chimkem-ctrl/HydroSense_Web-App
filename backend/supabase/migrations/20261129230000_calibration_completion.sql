alter table public.calibration_logs
  add column completed_at timestamptz,
  add column completed_by text;
