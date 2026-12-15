import { sendEmail } from "@/lib/email";
import { sql } from "@/lib/db";

export type DigestPrefs = {
  timezone: string;
  send_hour: number;
  birthday_lead_days: number;
  christmas_window: boolean;
  /** When true, include subscribed people year-round (not only in season). */
  year_round: boolean;
  last_sent_on: string | null;
};

export const DEFAULT_DIGEST_PREFS: DigestPrefs = {
  timezone: "America/New_York",
  send_hour: 8,
  birthday_lead_days: 30,
  christmas_window: true,
  year_round: false,
  last_sent_on: null,
};

const COMMON_TIMEZONES = [
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Phoenix",
  "America/Anchorage",
  "Pacific/Honolulu",
  "UTC",
] as const;

export function digestTimezoneOptions(): string[] {
  return [...COMMON_TIMEZONES];
}

export async function getDigestPrefs(userId: string): Promise<DigestPrefs> {
  const rows = await sql<{
    timezone: string;
    send_hour: number;
    birthday_lead_days: number;
    christmas_window: boolean;
    year_round: boolean;
    last_sent_on: string | null;
  }>(
    `select timezone, send_hour, birthday_lead_days, christmas_window,
            coalesce(year_round, false) as year_round,
            last_sent_on::text as last_sent_on
     from gift_digest_prefs where user_id = $1`,
    [userId],
  );
  if (!rows[0]) return { ...DEFAULT_DIGEST_PREFS };
  return {
    timezone: rows[0].timezone || DEFAULT_DIGEST_PREFS.timezone,
    send_hour: rows[0].send_hour,
    birthday_lead_days: rows[0].birthday_lead_days,
    christmas_window: rows[0].christmas_window,
    year_round: rows[0].year_round,
    last_sent_on: rows[0].last_sent_on,
  };
}

export async function listDigestSubscriptionIds(
  subscriberId: string,
): Promise<Set<string>> {
  const rows = await sql<{ person_id: string }>(
    `select person_id from gift_digest_subscriptions where subscriber_id = $1`,
    [subscriberId],
  );
  return new Set(rows.map((r) => r.person_id));
}

type ZonedClock = {
  y: number;
  m: number;
  d: number;
  hour: number;
  dateKey: string;
};

export function zonedClock(now: Date, timeZone: string): ZonedClock {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value ?? "0");
  const y = get("year");
  const m = get("month");
  const d = get("day");
  const hour = get("hour");
  return {
    y,
    m,
    d,
    hour,
    dateKey: `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
  };
}

/** Days until next birthday from a calendar day in the subscriber's zone. */
export function daysUntilBirthdayInZone(
  birthday: string | null | undefined,
  zoneY: number,
  zoneM: number,
  zoneD: number,
): number | null {
  if (!birthday) return null;
  const raw = birthday.slice(0, 10);
  const [, bm, bd] = raw.split("-").map(Number);
  if (!bm || !bd) return null;
  const todayUtc = Date.UTC(zoneY, zoneM - 1, zoneD);
  let nextY = zoneY;
  let nextUtc = Date.UTC(nextY, bm - 1, bd);
  if (nextUtc < todayUtc) {
    nextY += 1;
    nextUtc = Date.UTC(nextY, bm - 1, bd);
  }
  return Math.round((nextUtc - todayUtc) / 86400000);
}

export function inChristmasWindow(month: number, day: number): boolean {
  return month === 12 && day >= 1 && day <= 24;
}

export function personInDigestWindow(opts: {
  birthday: string | null;
  birthdayLeadDays: number;
  christmasWindow: boolean;
  yearRound: boolean;
  zoneY: number;
  zoneM: number;
  zoneD: number;
}): boolean {
  if (opts.yearRound) return true;
  if (opts.christmasWindow && inChristmasWindow(opts.zoneM, opts.zoneD)) {
    return true;
  }
  const days = daysUntilBirthdayInZone(
    opts.birthday,
    opts.zoneY,
    opts.zoneM,
    opts.zoneD,
  );
  return days != null && days <= opts.birthdayLeadDays;
}

type DigestItem = { title: string; price: string | null };
type DigestPersonBlock = {
  displayName: string;
  items: DigestItem[];
};

function formatPrice(price: string | null): string {
  if (price == null || price === "") return "—";
  const n = Number(price);
  if (Number.isFinite(n)) return `$${n.toFixed(2)}`;
  return String(price);
}

function buildDigestEmail(opts: {
  dateLabel: string;
  blocks: DigestPersonBlock[];
}): { subject: string; text: string; html: string } {
  const lines: string[] = [`Gift updates — ${opts.dateLabel}`, ""];
  const htmlParts: string[] = [
    `<p><b>Gift updates — ${escapeHtml(opts.dateLabel)}</b></p>`,
  ];

  for (const block of opts.blocks) {
    lines.push(block.displayName);
    htmlParts.push(`<p style="margin:16px 0 4px"><b>${escapeHtml(block.displayName)}</b></p><ul>`);
    for (const item of block.items) {
      const price = formatPrice(item.price);
      lines.push(`  • ${item.title} — ${price}`);
      htmlParts.push(
        `<li>${escapeHtml(item.title)} — ${escapeHtml(price)}</li>`,
      );
    }
    lines.push("");
    htmlParts.push("</ul>");
  }

  lines.push("—");
  lines.push("Ace McKilty Gift Registry");
  htmlParts.push(
    `<p style="margin-top:24px;color:#555;font-size:12px">Ace McKilty Gift Registry</p>`,
  );

  return {
    subject: `Gift updates — ${opts.dateLabel}`,
    text: lines.join("\n"),
    html: htmlParts.join("\n"),
  };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function dateLabel(dateKey: string): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  if (!y || !m || !d) return dateKey;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

/**
 * Window start for "items added since last digest".
 * Prefer last_sent_on midnight in zone; else 24h lookback.
 */
function sinceIso(lastSentOn: string | null, timeZone: string, now: Date): string {
  if (lastSentOn) {
    // Treat last_sent_on as the local calendar day already covered — next
    // digest starts at the following local midnight, approximated via UTC noon
    // of that day + 12h offset is messy; use end of that local day ≈ next midnight.
    // Simpler: items with created_at >= start of day after last_sent_on in zone.
    // We approximate by Date parsing last_sent_on as UTC date + 1 day.
    const [y, m, d] = lastSentOn.split("-").map(Number);
    const next = new Date(Date.UTC(y, m - 1, d + 1, 0, 0, 0));
    // Convert "local midnight after last_sent" roughly: use formatter offset.
    void timeZone;
    return next.toISOString();
  }
  return new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
}

async function collectDigestBlocks(opts: {
  subscriberId: string;
  prefs: DigestPrefs;
  clock: ZonedClock;
  since: string;
}): Promise<DigestPersonBlock[]> {
  const people = await sql<{
    person_id: string;
    display_name: string;
    birthday: string | null;
    list_id: string;
  }>(
    `select s.person_id,
            u.display_name,
            u.birthday::text as birthday,
            l.id as list_id
     from gift_digest_subscriptions s
     join users u on u.id = s.person_id
     join wish_lists l on l.list_type = 'personal'
     join wish_list_owners o on o.list_id = l.id and o.user_id = s.person_id
     join list_access a on a.list_id = l.id and a.user_id = s.subscriber_id
     where s.subscriber_id = $1`,
    [opts.subscriberId],
  );

  const blocks: DigestPersonBlock[] = [];
  for (const person of people) {
    if (
      !personInDigestWindow({
        birthday: person.birthday,
        birthdayLeadDays: opts.prefs.birthday_lead_days,
        christmasWindow: opts.prefs.christmas_window,
        yearRound: opts.prefs.year_round,
        zoneY: opts.clock.y,
        zoneM: opts.clock.m,
        zoneD: opts.clock.d,
      })
    ) {
      continue;
    }

    // Same visibility as the list UI for this subscriber: no restricted
    // gifts unless they are an editor or listed on item_viewers; shoppers
    // also honor display_date.
    const items = await sql<{ title: string; price: string | null }>(
      `select i.title, i.price::text as price
       from items i
       join list_access a
         on a.list_id = i.list_id and a.user_id = $3
       where i.list_id = $1
         and i.deleted = false
         and i.created_at >= $2::timestamptz
         and (
           i.restricted = false
           or a.role in ('editor', 'editor_shopper')
           or exists (
             select 1 from item_viewers v
             where v.item_id = i.id and v.user_id = $3
           )
         )
         and (
           a.role in ('editor', 'editor_shopper')
           or i.display_date is null
           or i.display_date <= current_date
         )
       order by i.created_at asc`,
      [person.list_id, opts.since, opts.subscriberId],
    );
    if (items.length === 0) continue;
    blocks.push({
      displayName: person.display_name,
      items: items.map((i) => ({ title: i.title, price: i.price })),
    });
  }

  blocks.sort((a, b) => a.displayName.localeCompare(b.displayName));
  return blocks;
}

async function markSent(userId: string, dateKey: string): Promise<void> {
  await sql(
    `insert into gift_digest_prefs (user_id, last_sent_on, updated_at)
     values ($1, $2::date, now())
     on conflict (user_id) do update
       set last_sent_on = excluded.last_sent_on,
           updated_at = now()`,
    [userId, dateKey],
  );
}

/**
 * Fire-and-forget entry point for page loads. Digests are due after each
 * subscriber's local send_hour. The hourly GitHub Action is the clock;
 * a signed-in visit can still release one that is already due. Safe to call
 * on every authenticated page.
 */
export function kickDueGiftDigests(): void {
  void runDueGiftDigests().catch((err) => {
    console.error("[gift-digest] kick failed", err);
  });
}

/**
 * Send due digests. Safe to call often — uses an advisory lock and
 * last_sent_on so each subscriber gets at most one send per local day.
 *
 * Timing: a digest is eligible once local time is at/after `send_hour` and
 * `last_sent_on` is not today. The hourly GitHub Action POSTs
 * /api/cron/gift-digest. A signed-in page load can also invoke this.
 * There is no in-process wall clock on the host.
 */
export async function runDueGiftDigests(
  now: Date = new Date(),
): Promise<{ checked: number; sent: number }> {
  // Serialize across workers; skip if another run holds the lock.
  let holdLock = false;
  try {
    const locked = await sql<{ ok: boolean }>(
      `select pg_try_advisory_lock(7288401) as ok`,
    );
    if (locked[0]?.ok === false) return { checked: 0, sent: 0 };
    holdLock = locked[0]?.ok === true;
  } catch {
    // PGlite / hosts without advisory locks — continue without a lock.
  }

  let checked = 0;
  let sent = 0;
  try {
    // Anyone with at least one subscription (prefs row optional).
    const subscribers = await sql<{
      user_id: string;
      email: string;
      timezone: string | null;
      send_hour: number | null;
      birthday_lead_days: number | null;
      christmas_window: boolean | null;
      year_round: boolean | null;
      last_sent_on: string | null;
    }>(
      `select distinct u.id as user_id, u.email,
              p.timezone, p.send_hour, p.birthday_lead_days, p.christmas_window,
              p.year_round, p.last_sent_on::text as last_sent_on
       from gift_digest_subscriptions s
       join users u on u.id = s.subscriber_id
       left join gift_digest_prefs p on p.user_id = u.id
       where u.email_verified_at is not null`,
    );

    for (const sub of subscribers) {
      checked += 1;
      const prefs: DigestPrefs = {
        timezone: sub.timezone || DEFAULT_DIGEST_PREFS.timezone,
        send_hour:
          sub.send_hour == null ? DEFAULT_DIGEST_PREFS.send_hour : sub.send_hour,
        birthday_lead_days:
          sub.birthday_lead_days == null
            ? DEFAULT_DIGEST_PREFS.birthday_lead_days
            : sub.birthday_lead_days,
        christmas_window:
          sub.christmas_window == null
            ? DEFAULT_DIGEST_PREFS.christmas_window
            : sub.christmas_window,
        year_round:
          sub.year_round == null
            ? DEFAULT_DIGEST_PREFS.year_round
            : sub.year_round,
        last_sent_on: sub.last_sent_on,
      };

      const clock = zonedClock(now, prefs.timezone);
      if (clock.hour < prefs.send_hour) continue;
      if (prefs.last_sent_on === clock.dateKey) continue;

      const since = sinceIso(prefs.last_sent_on, prefs.timezone, now);
      const blocks = await collectDigestBlocks({
        subscriberId: sub.user_id,
        prefs,
        clock,
        since,
      });

      // Mark the day covered even when quiet — avoids re-checking every request.
      await markSent(sub.user_id, clock.dateKey);

      if (blocks.length === 0) continue;

      const mail = buildDigestEmail({
        dateLabel: dateLabel(clock.dateKey),
        blocks,
      });
      const result = await sendEmail({
        to: sub.email,
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
      });
      if (result.ok) sent += 1;
      else console.error("[gift-digest] send failed", result.error);
    }
  } finally {
    if (holdLock) {
      await sql(`select pg_advisory_unlock(7288401)`).catch(() => {});
    }
  }

  return { checked, sent };
}

export async function setDigestSubscription(opts: {
  subscriberId: string;
  personId: string;
  subscribe: boolean;
}): Promise<{ ok?: string; error?: string }> {
  if (opts.subscriberId === opts.personId) {
    return { error: "You cannot subscribe to yourself." };
  }

  // Must still be able to shop their personal list.
  const access = await sql(
    `select 1
     from list_access a
     join wish_lists l on l.id = a.list_id and l.list_type = 'personal'
     join wish_list_owners o on o.list_id = l.id and o.user_id = $2
     where a.user_id = $1
     limit 1`,
    [opts.subscriberId, opts.personId],
  );
  if (access.length === 0) {
    return { error: "You do not have access to that list." };
  }

  if (opts.subscribe) {
    await sql(
      `insert into gift_digest_subscriptions (subscriber_id, person_id)
       values ($1, $2)
       on conflict do nothing`,
      [opts.subscriberId, opts.personId],
    );
    // Ensure prefs row exists with defaults.
    await sql(
      `insert into gift_digest_prefs (user_id)
       values ($1)
       on conflict (user_id) do nothing`,
      [opts.subscriberId],
    );
    return { ok: "Subscribed to gift-add emails for that person." };
  }

  await sql(
    `delete from gift_digest_subscriptions
     where subscriber_id = $1 and person_id = $2`,
    [opts.subscriberId, opts.personId],
  );
  return { ok: "Unsubscribed." };
}

export async function saveDigestPrefs(opts: {
  userId: string;
  timezone: string;
  sendHour: number;
  birthdayLeadDays: number;
  christmasWindow: boolean;
  yearRound: boolean;
}): Promise<{ ok?: string; error?: string }> {
  const timezone = opts.timezone.trim() || DEFAULT_DIGEST_PREFS.timezone;
  if (timezone.length > 64) return { error: "Timezone is too long." };
  if (opts.sendHour < 0 || opts.sendHour > 23) {
    return { error: "Choose an hour between 0 and 23." };
  }
  if (opts.birthdayLeadDays < 0 || opts.birthdayLeadDays > 365) {
    return { error: "Birthday lead days must be 0–365." };
  }

  await sql(
    `insert into gift_digest_prefs
       (user_id, timezone, send_hour, birthday_lead_days, christmas_window,
        year_round, updated_at)
     values ($1, $2, $3, $4, $5, $6, now())
     on conflict (user_id) do update set
       timezone = excluded.timezone,
       send_hour = excluded.send_hour,
       birthday_lead_days = excluded.birthday_lead_days,
       christmas_window = excluded.christmas_window,
       year_round = excluded.year_round,
       updated_at = now()`,
    [
      opts.userId,
      timezone,
      opts.sendHour,
      opts.birthdayLeadDays,
      opts.christmasWindow,
      opts.yearRound,
    ],
  );
  return { ok: "Digest settings saved." };
}
