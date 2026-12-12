-- Collapse whitespace and unify case-only store/source variants within each
-- list so "Amazon", "amazon", and " Amazon " count as one source.

update items
set source = btrim(regexp_replace(source, '\s+', ' ', 'g'))
where source is distinct from btrim(regexp_replace(source, '\s+', ' ', 'g'));

do $$
declare
  r record;
begin
  for r in
    select
      list_id,
      lower(btrim(regexp_replace(source, '\s+', ' ', 'g'))) as source_key,
      mode() within group (
        order by btrim(regexp_replace(source, '\s+', ' ', 'g'))
      ) as preferred
    from items
    where btrim(source) <> ''
    group by list_id, lower(btrim(regexp_replace(source, '\s+', ' ', 'g')))
    having count(distinct btrim(regexp_replace(source, '\s+', ' ', 'g'))) > 1
  loop
    update items
    set source = r.preferred
    where list_id = r.list_id
      and lower(btrim(regexp_replace(source, '\s+', ' ', 'g'))) = r.source_key
      and btrim(regexp_replace(source, '\s+', ' ', 'g')) is distinct from r.preferred;
  end loop;
end $$;
