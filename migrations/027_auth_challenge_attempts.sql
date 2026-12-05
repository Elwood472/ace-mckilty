-- Per-challenge failed 2FA attempt counter (limits guessing beyond IP caps).
-- Guarded so a missing auth_challenges table cannot brick every DB query.
do $$
begin
  if to_regclass('public.auth_challenges') is null then
    raise notice 'auth_challenges missing; skip failed_attempts column';
    return;
  end if;
  alter table auth_challenges
    add column if not exists failed_attempts integer not null default 0;
end
$$;
