alter table list_access
  drop constraint if exists list_access_role_check;
alter table list_access
  add constraint list_access_role_check
  check (role in ('viewer', 'editor', 'editor_shopper'));
