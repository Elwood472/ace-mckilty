-- Optional year-round digests (not only birthday / Christmas season).
alter table gift_digest_prefs
  add column if not exists year_round boolean not null default false;
