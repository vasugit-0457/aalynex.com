# Payment recovery monitoring and incident checklist

## Read-only checks (trusted operator only)

Run these queries in the Supabase SQL editor as an authorized operator. The aggregate RPC is executable by service_role, not anonymous or authenticated browsers. Never place the service key in a client.

```sql
select public.ax_project_recovery_health();
select jobname, schedule, active
from cron.job where jobname = 'aalynex-project-recovery-v2';
```

Review pending/due webhook receipts, due unverified intents, retry-required outcomes and active holds. Due verified intents are not evidence of failed charges. A successful cron execution is not proof that an HTTP worker successfully reconciled payments; inspect the Edge Function result and the recorded outcome.

## Escalation

- If a charge is uncertain, do not initiate another payment. Review the existing checkout intent, canonical provider payment and server proof via the existing recovery flow.
- If a hold is active, use the approved finance review path; never clear a hold manually to unlock delivery.
- If the worker is paused, verify billing approval, server-side configuration and worker credentials before any authorized activation. This patch does not enable the scheduler or initiate provider calls.
- For browser problems, collect only the fixed [Aalynex] diagnostic code and approximate timestamp. Do not ask for tokens, signed media URLs, customer information or raw provider responses.

The diagnostic helper is local console output only, limited to one entry per fixed code per 30 seconds. No external telemetry, alert delivery or log retention is configured by this patch.
