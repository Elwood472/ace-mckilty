-- Per-challenge failed 2FA attempt counter (limits guessing beyond IP caps).
alter table auth_challenges
  add column if not exists failed_attempts integer not null default 0;
