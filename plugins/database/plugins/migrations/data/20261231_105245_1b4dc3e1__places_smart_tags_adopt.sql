-- Custom SQL migration file, put your code below! --
-- migration: 20261231_105245__places_smart_tags_adopt --
-- The smart tags (Permanently closed, the four price levels): the tags the user
-- already had become them, and every place tagged with one by hand keeps it as
-- the user's own word (`smart_overrides`), which wins over Google. "40€" is €€€
-- and "100+€" is €€€€ (the user's mapping). Nothing on an empty tag table: a
-- fresh install seeds its own. Every statement is a no-op once applied.
UPDATE place_tags SET smart = 'closed', on_pin = false
WHERE id = (
    SELECT id FROM place_tags
    WHERE lower(name) = 'permanently closed' AND role IS NULL AND smart IS NULL
    ORDER BY (parent_id IS NOT NULL), created_at, id LIMIT 1)
  AND NOT EXISTS (SELECT 1 FROM place_tags WHERE smart = 'closed');
--> statement-breakpoint
-- No such tag: added as the last root. A rank with 'V' appended sorts right after it.
INSERT INTO place_tags (id, name, parent_id, color, icon, smart, on_pin, tree_rank)
SELECT 'ptag-' || extract(epoch FROM now())::bigint || '-' || substr(md5(random()::text), 1, 6),
  'Permanently closed', NULL, '#78716c', 'block', 'closed', false,
  (SELECT max(tree_rank COLLATE "C") FROM place_tags WHERE parent_id IS NULL) || 'V'
WHERE EXISTS (SELECT 1 FROM place_tags WHERE parent_id IS NULL)
  AND NOT EXISTS (SELECT 1 FROM place_tags WHERE smart = 'closed');
--> statement-breakpoint
-- The price levels, among the children of the root "Price" (no such tag: the
-- user deleted it, and gets no price tags). A tag already named after a level
-- is taken before one renamed to it.
WITH level(smart, tag_name, known_as, choice) AS (VALUES
    ('price-1', '€', '€', 0), ('price-2', '€€', '€€', 0),
    ('price-3', '€€€', '€€€', 0), ('price-4', '€€€€', '€€€€', 0),
    ('price-3', '€€€', '40€', 1), ('price-4', '€€€€', '100+€', 1)),
picked AS (
  SELECT DISTINCT ON (l.smart) t.id, l.smart, l.tag_name
  FROM level l JOIN place_tags t ON t.name = l.known_as AND t.smart IS NULL AND t.role IS NULL
  JOIN place_tags p ON p.id = t.parent_id AND p.parent_id IS NULL AND p.name = 'Price'
  WHERE NOT EXISTS (SELECT 1 FROM place_tags h WHERE h.smart = l.smart)
  ORDER BY l.smart, l.choice, t.created_at, t.id)
UPDATE place_tags t
SET smart = p.smart, name = p.tag_name, on_pin = p.smart IN ('price-3', 'price-4')
FROM picked p WHERE t.id = p.id;
--> statement-breakpoint
INSERT INTO place_tags (id, name, parent_id, icon, smart, on_pin, tree_rank)
SELECT 'ptag-' || extract(epoch FROM now())::bigint || '-' || substr(md5(random()::text || l.smart), 1, 6),
  l.tag_name, p.id, l.icon, l.smart, l.on_pin,
  coalesce((SELECT max(c.tree_rank COLLATE "C") FROM place_tags c WHERE c.parent_id = p.id), 'a0') || l.suffix
FROM (VALUES
    ('price-1', '€', 'euro-symbol', false, 'F'), ('price-2', '€€', 'euro-symbol', false, 'G'),
    ('price-3', '€€€', 'euro-symbol', true, 'H'), ('price-4', '€€€€', 'diamond', true, 'I')
  ) AS l(smart, tag_name, icon, on_pin, suffix)
JOIN (SELECT id FROM place_tags WHERE parent_id IS NULL AND name = 'Price' ORDER BY created_at, id LIMIT 1) p ON true
WHERE NOT EXISTS (SELECT 1 FROM place_tags h WHERE h.smart = l.smart);
--> statement-breakpoint
-- Cheapest first (the ramp shades follow the order), then whatever else the
-- group holds, in its own order: 'b' + two base-62 digits, as when ranks became
-- fractional. Only while the levels are out of order.
WITH grp AS (
  SELECT parent_id FROM place_tags WHERE smart LIKE 'price-%'
  GROUP BY parent_id
  HAVING array_agg(smart ORDER BY tree_rank COLLATE "C") <> array_agg(smart ORDER BY smart COLLATE "C")),
ordered AS (
  SELECT t.id, (row_number() OVER (PARTITION BY t.parent_id
      ORDER BY (t.smart IS NULL), t.smart COLLATE "C", t.tree_rank COLLATE "C", t.id) - 1) AS n
  FROM place_tags t JOIN grp g ON g.parent_id = t.parent_id)
UPDATE place_tags t
SET tree_rank = 'b'
  || substr('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', (o.n / 62)::int + 1, 1)
  || substr('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', (o.n % 62)::int + 1, 1)
FROM ordered o WHERE t.id = o.id;
--> statement-breakpoint
-- Each hand-set smart tag becomes the place's override (the dearest, where two
-- prices were set) and leaves its stored tags, whose order is kept.
WITH held AS (
  SELECT p.id,
    bool_or(t.smart = 'closed') AS closed,
    max(CASE WHEN t.smart LIKE 'price-%' THEN substr(t.smart, 7)::int END) AS price
  FROM places p
  CROSS JOIN LATERAL jsonb_array_elements_text(p.tags) AS e(tag_id)
  JOIN place_tags t ON t.id = e.tag_id AND t.smart IS NOT NULL
  GROUP BY p.id)
UPDATE places p
SET smart_overrides = p.smart_overrides
    || CASE WHEN h.closed THEN '{"closed": true}'::jsonb ELSE '{}'::jsonb END
    || CASE WHEN h.price IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('price', h.price) END,
  tags = coalesce((
    SELECT jsonb_agg(e.tag_id ORDER BY e.n) FROM jsonb_array_elements_text(p.tags) WITH ORDINALITY AS e(tag_id, n)
    WHERE NOT EXISTS (SELECT 1 FROM place_tags t WHERE t.id = e.tag_id AND t.smart IS NOT NULL)), '[]'::jsonb),
  auto_tags = coalesce((
    SELECT jsonb_agg(e.tag_id ORDER BY e.n) FROM jsonb_array_elements_text(p.auto_tags) WITH ORDINALITY AS e(tag_id, n)
    WHERE NOT EXISTS (SELECT 1 FROM place_tags t WHERE t.id = e.tag_id AND t.smart IS NOT NULL)), '[]'::jsonb)
FROM held h WHERE p.id = h.id;
