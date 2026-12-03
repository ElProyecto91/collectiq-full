/*
# LEGO prices: automatic refresh queue

Idempotent. Only ADDS a table and a function.

- lego_color_ref: Rebrickable colour id -> name/rgb. The Worker has no access to the catalog (Turso), so the app
  sends the colours it knows (route lego-colors) and the hourly price job reads them here to match Brick Owl colours.
  No policy: only the Worker (service role) can read or write it.
- lego_price_queue(limit, fresh_days): the parts (part+colour) and sets that people own and that have no price yet, or
  whose price is older than fresh_days (errors are retried after 1 hour). Never priced first, then the oldest.
  Parts whose colour is not in lego_color_ref yet are skipped until the app has sent it. Service role only.
*/

CREATE TABLE IF NOT EXISTS public.lego_color_ref (
  color_id   integer PRIMARY KEY,
  name       text NOT NULL,
  rgb        text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.lego_color_ref ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lego_color_ref FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.lego_price_queue(p_limit integer, p_fresh_days integer DEFAULT 14)
RETURNS TABLE (kind text, item_num text, color_id integer, color_name text, color_rgb text)
LANGUAGE sql
STABLE
AS $$
  WITH wanted AS (
    SELECT 'part'::text AS kind, part_num AS item_num, up.color_id
      FROM public.user_lego_parts up WHERE up.quantity > 0 GROUP BY part_num, up.color_id
    UNION
    SELECT 'set'::text, set_num, -1 FROM public.user_lego_sets GROUP BY set_num
  )
  SELECT w.kind, w.item_num, w.color_id, c.name, c.rgb
  FROM wanted w
  LEFT JOIN public.lego_color_ref c ON w.kind = 'part' AND c.color_id = w.color_id
  LEFT JOIN public.lego_prices p ON p.kind = w.kind AND p.item_num = w.item_num AND p.color_id = w.color_id
  WHERE (w.kind = 'set' OR c.color_id IS NOT NULL)
    AND (p.item_num IS NULL
         OR (p.status = 'error' AND p.fetched_at < now() - interval '1 hour')
         OR (p.status <> 'error' AND p.fetched_at < now() - make_interval(days => p_fresh_days)))
  ORDER BY (p.item_num IS NULL) DESC, p.fetched_at ASC NULLS FIRST, w.item_num, w.color_id
  LIMIT GREATEST(p_limit, 0);
$$;

REVOKE ALL ON FUNCTION public.lego_price_queue(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lego_price_queue(integer, integer) TO service_role;
