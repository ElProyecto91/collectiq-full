/*
# LEGO: reserving loose parts works across a household

Safe to run at any time and more than once: it only REPLACES one function (same name, same signature, same
return value), so the app keeps working before and after.

## The problem
assign_lego_set_parts computed "free" from the CALLER's own rows only, while the app shows (and plans with) the
household's stock: the sum of every member's user_lego_parts. So when the pieces were another member's, the
function silently reserved nothing: the screen said "free", the reservation came back empty.

## The fix
free = owned by ANY member of the household - reserved by ANY member's set copies, for each (part, color).
Without a household, household_user_ids(user) is just the user, so single-user behaviour is unchanged.
The advisory lock is now one per household (the lowest member id), so two members reserving at the same time
cannot both take the same free pieces. The set copy must still belong to the caller.

Requires 20261101090000_households.sql (household_user_ids), already applied.

## Rollback
The previous body is at the bottom of this file, commented out. Run it to go back.
*/

CREATE OR REPLACE FUNCTION public.assign_lego_set_parts(
  p_telegram_user_id bigint, p_user_set_id uuid, p_items jsonb)
RETURNS integer
LANGUAGE plpgsql
AS $$
DECLARE
  r record;
  members bigint[];
  free_qty integer;
  take integer;
  n integer := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.user_lego_sets
                  WHERE id = p_user_set_id AND telegram_user_id = p_telegram_user_id) THEN
    RAISE EXCEPTION 'set copy not found';
  END IF;

  -- everyone who shares a collection with the caller (only the caller when there is no household)
  SELECT array_agg(x) INTO members FROM public.household_user_ids(p_telegram_user_id) AS x;

  -- serialize reservations of one household: free quantities come from the other copies
  PERFORM pg_advisory_xact_lock((SELECT min(m) FROM unnest(members) AS m));

  DELETE FROM public.user_lego_set_allocations WHERE user_set_id = p_user_set_id;

  FOR r IN
    SELECT x.part_num, x.color_id, SUM(x.quantity)::integer AS quantity
    FROM jsonb_to_recordset(p_items) AS x(part_num text, color_id integer, quantity integer)
    WHERE x.part_num IS NOT NULL AND x.color_id IS NOT NULL AND x.quantity > 0
    GROUP BY x.part_num, x.color_id
  LOOP
    SELECT (COALESCE((SELECT SUM(u.quantity) FROM public.user_lego_parts u
                       WHERE u.telegram_user_id = ANY (members)
                         AND u.part_num = r.part_num AND u.color_id = r.color_id), 0)
          - COALESCE((SELECT SUM(a.quantity) FROM public.user_lego_set_allocations a
                       WHERE a.telegram_user_id = ANY (members)
                         AND a.part_num = r.part_num AND a.color_id = r.color_id), 0))::integer
      INTO free_qty;
    take := LEAST(r.quantity, free_qty);
    IF take > 0 THEN
      INSERT INTO public.user_lego_set_allocations (telegram_user_id, user_set_id, part_num, color_id, quantity)
      VALUES (p_telegram_user_id, p_user_set_id, r.part_num, r.color_id, take);
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END;
$$;

/* ── ROLLBACK: previous version (counts only the caller's own rows). Uncomment and run to go back. ──

CREATE OR REPLACE FUNCTION public.assign_lego_set_parts(
  p_telegram_user_id bigint, p_user_set_id uuid, p_items jsonb)
RETURNS integer
LANGUAGE plpgsql
AS $$
DECLARE
  r record;
  free_qty integer;
  take integer;
  n integer := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.user_lego_sets
                  WHERE id = p_user_set_id AND telegram_user_id = p_telegram_user_id) THEN
    RAISE EXCEPTION 'set copy not found';
  END IF;

  PERFORM pg_advisory_xact_lock(p_telegram_user_id);

  DELETE FROM public.user_lego_set_allocations WHERE user_set_id = p_user_set_id;

  FOR r IN
    SELECT x.part_num, x.color_id, SUM(x.quantity)::integer AS quantity
    FROM jsonb_to_recordset(p_items) AS x(part_num text, color_id integer, quantity integer)
    WHERE x.part_num IS NOT NULL AND x.color_id IS NOT NULL AND x.quantity > 0
    GROUP BY x.part_num, x.color_id
  LOOP
    SELECT COALESCE((SELECT u.quantity FROM public.user_lego_parts u
                      WHERE u.telegram_user_id = p_telegram_user_id
                        AND u.part_num = r.part_num AND u.color_id = r.color_id), 0)
         - COALESCE((SELECT SUM(a.quantity) FROM public.user_lego_set_allocations a
                      WHERE a.telegram_user_id = p_telegram_user_id
                        AND a.part_num = r.part_num AND a.color_id = r.color_id), 0)
      INTO free_qty;
    take := LEAST(r.quantity, free_qty);
    IF take > 0 THEN
      INSERT INTO public.user_lego_set_allocations (telegram_user_id, user_set_id, part_num, color_id, quantity)
      VALUES (p_telegram_user_id, p_user_set_id, r.part_num, r.color_id, take);
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END;
$$;
*/
