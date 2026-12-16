SELECT cron.schedule(
  'nightly-completed-job-log-cleanup',
  '20 3 * * *',
  $$DELETE FROM cron.job_run_details
    WHERE start_time < now() - interval '7 days'
      AND end_time IS NOT NULL;$$
);