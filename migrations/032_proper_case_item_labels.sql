-- Default category and store/source labels to Proper Case when the stored
-- spelling is all-lowercase or all-uppercase (no intentional mixed case).
-- Then restore known store brand spellings that initcap would mangle.

update items
set category = initcap(btrim(regexp_replace(category, '\s+', ' ', 'g')))
where category is not null
  and btrim(category) <> ''
  and (
    btrim(regexp_replace(category, '\s+', ' ', 'g')) !~ '[A-Z]'
    or btrim(regexp_replace(category, '\s+', ' ', 'g')) !~ '[a-z]'
  )
  and category is distinct from
    initcap(btrim(regexp_replace(category, '\s+', ' ', 'g')));

update items
set source = initcap(btrim(regexp_replace(source, '\s+', ' ', 'g')))
where source is not null
  and btrim(source) <> ''
  and (
    btrim(regexp_replace(source, '\s+', ' ', 'g')) !~ '[A-Z]'
    or btrim(regexp_replace(source, '\s+', ' ', 'g')) !~ '[a-z]'
  )
  and source is distinct from
    initcap(btrim(regexp_replace(source, '\s+', ' ', 'g')));

-- Known brand spellings (case-insensitive match on collapsed whitespace).
update items
set source = v.canonical
from (
  values
    ('amazon', 'Amazon'),
    ('entertainment earth', 'Entertainment Earth'),
    ('art.com', 'Art.com'),
    ('etsy', 'Etsy'),
    ('walmart', 'Walmart'),
    ('target', 'Target'),
    ('best buy', 'Best Buy'),
    ('apple', 'Apple'),
    ('ebay', 'eBay'),
    ('riot games', 'Riot Games'),
    ('steam', 'Steam'),
    ('nintendo', 'Nintendo'),
    ('playstation', 'PlayStation'),
    ('xbox', 'Xbox'),
    ('newegg', 'Newegg'),
    ('home depot', 'Home Depot'),
    ('lowe''s', 'Lowe''s'),
    ('wayfair', 'Wayfair'),
    ('costco', 'Costco'),
    ('gamestop', 'GameStop'),
    ('barnes & noble', 'Barnes & Noble')
) as v(identity, canonical)
where lower(btrim(regexp_replace(source, '\s+', ' ', 'g'))) = v.identity
  and source is distinct from v.canonical;
