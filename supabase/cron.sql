-- Outreach Agent: send-queue timer. Run this in the Supabase SQL editor AFTER you deploy.
-- It calls your app every minute. Each call sends at most one approved email.
--
-- Before you run it, replace these 2 placeholders:
--   YOUR_APP_URL      -> your Vercel URL, for example https://outreach-agent-xyz.vercel.app
--   YOUR_CRON_SECRET  -> the CRON_SECRET value from your Vercel environment variables

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Remove an older copy of the job, if there is one.
select cron.unschedule(jobid) from cron.job where jobname = 'outreach-send-queue';

select cron.schedule(
  'outreach-send-queue',
  '* * * * *',
  $$
  select net.http_post(
    url := 'YOUR_APP_URL/api/queue/tick',
    headers := jsonb_build_object('Authorization', 'Bearer YOUR_CRON_SECRET', 'Content-Type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
  $$
);

-- Check it:   select * from cron.job_run_details order by start_time desc limit 5;
-- Stop it:    select cron.unschedule('outreach-send-queue');
