/*
# App errors: what went wrong, for the admin panel

Idempotent. Only ADDS a table.

One row per distinct error (fingerprint) per time window: repeats only raise `count` and `last_seen`, so a loop does
not flood the table. Written by the Worker (route log-error, or the Worker's own exceptions and cron problems) and read
by the admin panel (route admin-errors, admin only). Rows older than 14 days are deleted by the daily cron.
No policy and no grants for anon/authenticated: only the service role can touch it.
*/

CREATE TABLE IF NOT EXISTS public.app_errors (
  id          bigserial PRIMARY KEY,
  fingerprint text NOT NULL,
  source      text NOT NULL CHECK (source IN ('client', 'worker')),
  kind        text NOT NULL,
  message     text NOT NULL,
  detail      text,
  route       text,
  version     text,
  user_id     bigint,
  context     jsonb,
  count       integer NOT NULL DEFAULT 1,
  first_seen  timestamptz NOT NULL DEFAULT now(),
  last_seen   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS app_errors_fp_idx   ON public.app_errors (fingerprint, last_seen DESC);
CREATE INDEX IF NOT EXISTS app_errors_last_idx ON public.app_errors (last_seen DESC);

ALTER TABLE public.app_errors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_errors FROM anon, authenticated;
REVOKE ALL ON SEQUENCE public.app_errors_id_seq FROM anon, authenticated;
