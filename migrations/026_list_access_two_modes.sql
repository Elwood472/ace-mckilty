-- Two modes only: shopper (viewer) and shopper/editor (editor_shopper).
update list_access set role = 'editor_shopper' where role = 'editor';

alter table list_access
  drop constraint if exists list_access_role_check;
alter table list_access
  add constraint list_access_role_check
  check (role in ('viewer', 'editor_shopper'));
