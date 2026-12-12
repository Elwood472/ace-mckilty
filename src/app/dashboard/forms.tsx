"use client";

import { useActionState, useEffect, useState } from "react";
import {
  createListEmailInvite,
  decideAccessRequest,
  requestListAccessByEmail,
  type ActionState,
} from "@/app/actions/access";
import {
  saveDigestPrefsAction,
  toggleDigestSubscriptionAction,
  type DigestActionState,
} from "@/app/actions/gift-digest";
import { createTogetherList } from "@/app/actions/lists";
import { CsrfField } from "@/components/csrf-field";
import { Flash } from "@/components/flash";

export type DigestPrefsFormValues = {
  timezone: string;
  send_hour: number;
  birthday_lead_days: number;
  christmas_window: boolean;
  year_round: boolean;
};

const initial: ActionState = {};

const HOME_INVITE_FLASH_KEY = "ace-home-invite-flash";

function readHomeInviteFlash(): { ok?: string; error?: string } {
  if (typeof window === "undefined") return {};
  try {
    const raw = sessionStorage.getItem(HOME_INVITE_FLASH_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as { ok?: string; error?: string };
    return {
      ok: typeof parsed.ok === "string" ? parsed.ok : undefined,
      error: typeof parsed.error === "string" ? parsed.error : undefined,
    };
  } catch {
    return {};
  }
}

function writeHomeInviteFlash(next: { ok?: string; error?: string }) {
  try {
    if (!next.ok && !next.error) sessionStorage.removeItem(HOME_INVITE_FLASH_KEY);
    else sessionStorage.setItem(HOME_INVITE_FLASH_KEY, JSON.stringify(next));
  } catch {
    /* ignore quota / private mode */
  }
}

export function InviteMyListForm({
  csrf,
  listId,
}: {
  csrf: string;
  listId: string;
}) {
  const [state, action, pending] = useActionState(createListEmailInvite, initial);
  // Survive dashboard remounts so the green “Invite emailed to …” stays visible.
  const [flash, setFlash] = useState<{ ok?: string; error?: string }>({});
  useEffect(() => {
    setFlash(readHomeInviteFlash());
  }, []);
  useEffect(() => {
    if (state.ok) {
      const next = { ok: state.ok };
      setFlash(next);
      writeHomeInviteFlash(next);
    } else if (state.error) {
      const next = { error: state.error };
      setFlash(next);
      writeHomeInviteFlash(next);
    }
  }, [state.ok, state.error]);

  return (
    <form
      action={action}
      className="space-y-2"
      onSubmit={() => {
        setFlash({});
        writeHomeInviteFlash({});
      }}
    >
      <CsrfField token={csrf} />
      <input type="hidden" name="listId" value={listId} />
      <Flash error={flash.error} ok={flash.ok} />
      <label className="label" htmlFor="invite-email">
        Friend&apos;s email
      </label>
      <input
        id="invite-email"
        name="email"
        type="email"
        className="field"
        required
        placeholder="friend@example.com"
      />
      <button type="submit" className="btn btn-primary" disabled={pending}>
        {pending ? "Sending…" : "Email invite link"}
      </button>
      <p style={{ fontSize: 12, color: "#555", margin: 0 }}>
        Sends an email with an invite link. Look for the green confirmation
        above when it goes out.
      </p>
    </form>
  );
}

export function FindByEmailForm({ csrf }: { csrf: string }) {
  const [state, action, pending] = useActionState(
    requestListAccessByEmail,
    initial,
  );

  return (
    <form action={action} className="space-y-2">
      <CsrfField token={csrf} />
      <Flash error={state.error} ok={state.ok} />
      <label className="label" htmlFor="find-email">
        Their email (exact match)
      </label>
      <input
        id="find-email"
        name="email"
        type="email"
        className="field"
        required
        placeholder="friend@example.com"
        autoComplete="email"
      />
      <button type="submit" className="btn btn-primary" disabled={pending}>
        {pending ? "Sending…" : "Request access"}
      </button>
      <p style={{ fontSize: 12, color: "#555", margin: 0 }}>
        Exact email only — no name search. We won&apos;t say whether that email
        has an account; if it does, they must approve your request. Lists you
        already can view stay on Home.
      </p>
    </form>
  );
}

export function DecideRequestForm({
  csrf,
  requestId,
}: {
  csrf: string;
  requestId: string;
}) {
  const [state, action, pending] = useActionState(decideAccessRequest, initial);
  return (
    <div>
      <Flash error={state.error} ok={state.ok} />
      <form action={action} style={{ display: "inline" }}>
        <CsrfField token={csrf} />
        <input type="hidden" name="requestId" value={requestId} />
        <input type="hidden" name="decision" value="approve" />
        <button type="submit" className="btn" disabled={pending} style={{ marginRight: 6 }}>
          Approve
        </button>
      </form>
      <form action={action} style={{ display: "inline" }}>
        <CsrfField token={csrf} />
        <input type="hidden" name="requestId" value={requestId} />
        <input type="hidden" name="decision" value="deny" />
        <button type="submit" className="btn" disabled={pending}>
          Deny
        </button>
      </form>
    </div>
  );
}

export function CreateTogetherForm({
  csrf,
  candidates,
}: {
  csrf: string;
  candidates: { id: string; display_name: string }[];
}) {
  const [state, action, pending] = useActionState(createTogetherList, initial);
  return (
    <form action={action} className="space-y-2">
      <CsrfField token={csrf} />
      <Flash error={state.error} />
      <label className="label" htmlFor="together-title">
        Title
      </label>
      <input
        id="together-title"
        name="title"
        className="field"
        required
        maxLength={120}
        placeholder="Mom & Dad — shared list"
      />
      <label className="label" htmlFor="anniversary">
        Anniversary (optional)
      </label>
      <input id="anniversary" name="anniversary" type="date" className="field" />
      <p style={{ fontSize: 12, color: "#555", margin: 0 }}>
        Shared list for a couple or group gift. Anniversary is optional metadata —
        not a home directory.
      </p>
      <fieldset style={{ border: "1px solid #ccc", padding: 8 }}>
        <legend style={{ fontSize: 12, fontWeight: 700 }}>Also owns this list</legend>
        {candidates.length === 0 ? (
          <p style={{ fontSize: 12, color: "#555", margin: 0 }}>
            Invite or approve someone first, then add them as a co-owner.
          </p>
        ) : (
          candidates.map((c) => (
            <label
              key={c.id}
              style={{ display: "block", fontSize: 13, marginBottom: 4 }}
            >
              <input type="checkbox" name="ownerIds" value={c.id} /> {c.display_name}
            </label>
          ))
        )}
      </fieldset>
      <button type="submit" className="btn btn-primary" disabled={pending}>
        {pending ? "Creating…" : "Create together list"}
      </button>
    </form>
  );
}

const digestInitial: DigestActionState = {};

export function DigestSubscribeForm({
  csrf,
  personId,
  subscribed,
}: {
  csrf: string;
  personId: string;
  subscribed: boolean;
}) {
  const [state, action, pending] = useActionState(
    toggleDigestSubscriptionAction,
    digestInitial,
  );

  return (
    <form action={action} style={{ display: "inline" }}>
      <CsrfField token={csrf} />
      <input type="hidden" name="personId" value={personId} />
      <input type="hidden" name="subscribe" value={subscribed ? "0" : "1"} />
      <button
        type="submit"
        className="btn"
        disabled={pending}
        title={
          subscribed
            ? "Stop daily gift-add emails for this person"
            : "Email me when they add gifts (in season)"
        }
        style={{ textDecoration: "none", padding: "0 8px", fontSize: 12 }}
      >
        {pending ? "…" : subscribed ? "Subscribed" : "Subscribe"}
      </button>
      {state.error ? (
        <span style={{ fontSize: 11, color: "#900", marginLeft: 6 }}>
          {state.error}
        </span>
      ) : null}
    </form>
  );
}

export function DigestPrefsForm({
  csrf,
  prefs,
  timezones,
}: {
  csrf: string;
  prefs: DigestPrefsFormValues;
  timezones: string[];
}) {
  const [state, action, pending] = useActionState(
    saveDigestPrefsAction,
    digestInitial,
  );

  return (
    <form action={action} className="space-y-2" style={{ maxWidth: 520 }}>
      <CsrfField token={csrf} />
      <Flash error={state.error} ok={state.ok} />
      <p style={{ fontSize: 13, color: "#444", margin: "0 0 8px" }}>
        One daily email listing people you subscribe to who added gifts — name,
        item, and price only (no item links). By default, only near their
        birthday (lead days) and/or Dec&nbsp;1–24. Turn on year-round to get
        adds anytime. Quiet days send nothing.
      </p>
      <p style={{ fontSize: 13, color: "#444", margin: "0 0 8px" }}>
        <b>Send hour</b> is the earliest local time. The email actually goes out
        the first time someone opens this site after that hour, or when the
        scheduled hourly cron hits{" "}
        <code style={{ fontSize: 12 }}>/api/cron/gift-digest</code>. Without the
        cron, a quiet morning until 11am means the mail waits until then.
      </p>
      <label className="label" htmlFor="digest-tz">
        Time zone
      </label>
      <select
        id="digest-tz"
        name="timezone"
        className="field"
        defaultValue={prefs.timezone}
      >
        {timezones.map((tz) => (
          <option key={tz} value={tz}>
            {tz}
          </option>
        ))}
      </select>
      <label className="label" htmlFor="digest-hour">
        Send hour (0–23, local)
      </label>
      <input
        id="digest-hour"
        name="sendHour"
        type="number"
        min={0}
        max={23}
        className="field"
        defaultValue={prefs.send_hour}
        required
      />
      <label className="label" htmlFor="digest-lead">
        Days before birthday
      </label>
      <input
        id="digest-lead"
        name="birthdayLeadDays"
        type="number"
        min={0}
        max={365}
        className="field"
        defaultValue={prefs.birthday_lead_days}
        required
      />
      <label
        htmlFor="digest-xmas"
        style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13 }}
      >
        <input
          id="digest-xmas"
          name="christmasWindow"
          type="checkbox"
          defaultChecked={prefs.christmas_window}
        />
        Also include Dec 1–24 (Christmas)
      </label>
      <label
        htmlFor="digest-year-round"
        style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13 }}
      >
        <input
          id="digest-year-round"
          name="yearRound"
          type="checkbox"
          defaultChecked={prefs.year_round}
        />
        Anytime they add gifts (year-round, not only in season)
      </label>
      <button type="submit" className="btn btn-primary" disabled={pending}>
        {pending ? "Saving…" : "Save digest settings"}
      </button>
    </form>
  );
}
