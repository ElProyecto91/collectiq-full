/*
# LEGO "Detective": what the person decided about each candidate set

Safe to run at any time and more than once: it only ADDS a table. Until it exists the app keeps working and stores
these decisions on the device instead (see services/lego-candidates.ts), then uses this table as soon as it appears.

## Model
One row per (user, set): state 'kept' (follow this candidate) or 'dismissed' (not it). No row = still an open
candidate. Confirming a candidate is not stored here: it adds a copy to user_lego_sets and reserves pieces, and the
row (if any) is removed.

## Security
Same pattern as the other LEGO user tables (see 20261004090000_lego_user_inventory.sql): open RLS while the app has
trusted users only. It is added to the household list in 20261101092000_close_rls.sql so closing RLS covers it too.
*/

CREATE TABLE IF NOT EXISTS public.user_lego_candidates (
  telegram_user_id bigint NOT NULL,
  set_num          text   NOT NULL,
  state            text   NOT NULL CHECK (state IN ('kept', 'dismissed')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (telegram_user_id, set_num)
);

ALTER TABLE public.user_lego_candidates ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "user_lego_candidates_all" ON public.user_lego_candidates;
CREATE POLICY "user_lego_candidates_all" ON public.user_lego_candidates
  FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
