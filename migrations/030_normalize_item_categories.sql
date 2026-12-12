-- Collapse whitespace and unify case-only category variants within each list
-- so "Books", "books", and " Books " count as one category.

update items
set category = btrim(regexp_replace(category, '\s+', ' ', 'g'))
where category is distinct from btrim(regexp_replace(category, '\s+', ' ', 'g'));

do $$
declare
  r record;
begin
  for r in
    select
      list_id,
      lower(btrim(regexp_replace(category, '\s+', ' ', 'g'))) as cat_key,
      mode() within group (
        order by btrim(regexp_replace(category, '\s+', ' ', 'g'))
      ) as preferred
    from items
    where btrim(category) <> ''
    group by list_id, lower(btrim(regexp_replace(category, '\s+', ' ', 'g')))
    having count(distinct btrim(regexp_replace(category, '\s+', ' ', 'g'))) > 1
  loop
    update items
    set category = r.preferred
    where list_id = r.list_id
      and lower(btrim(regexp_replace(category, '\s+', ' ', 'g'))) = r.cat_key
      and btrim(regexp_replace(category, '\s+', ' ', 'g')) is distinct from r.preferred;
  end loop;
end $$;
