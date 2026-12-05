-- Daily gift-add digests: per-person opt-in + subscriber send prefs.

create table if not exists gift_digest_prefs (
  user_id uuid primary key references users(id) on delete cascade,
  timezone text not null default 'America/New_York',
  send_hour smallint not null default 8
    check (send_hour >= 0 and send_hour <= 23),
  birthday_lead_days integer not null default 30
    check (birthday_lead_days >= 0 and birthday_lead_days <= 365),
  christmas_window boolean not null default true,
  last_sent_on date,
  updated_at timestamptz not null default now()
);

create table if not exists gift_digest_subscriptions (
  subscriber_id uuid not null references users(id) on delete cascade,
  person_id uuid not null references users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (subscriber_id, person_id),
  check (subscriber_id <> person_id)
);

create index if not exists gift_digest_subscriptions_person_idx
  on gift_digest_subscriptions (person_id);
