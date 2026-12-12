import Link from "next/link";
import { SiteHeader } from "@/components/site-header";
import { ensureCsrfToken } from "@/lib/csrf";
import {
  digestTimezoneOptions,
  getDigestPrefs,
} from "@/lib/gift-digest";
import { requireAppUser } from "@/lib/session";
import { DigestPrefsForm } from "@/app/dashboard/forms";

export default async function SettingsPage() {
  const user = await requireAppUser();
  const csrf = await ensureCsrfToken();
  const prefs = await getDigestPrefs(user.id);

  return (
    <>
      <SiteHeader user={user} />
      <main className="site-main">
        <p>
          <Link href="/dashboard">← Home</Link>
          {" · "}
          <Link href={`/profile/${user.id}`}>My profile</Link>
          {" · "}
          <Link href="/profile/edit">Edit profile</Link>
          {" · "}
          <Link href="/profile/security">Sign-in security</Link>
        </p>
        <h1 className="brand-title" style={{ fontSize: 22, marginTop: 8 }}>
          Settings
        </h1>
        <p style={{ color: "#555", maxWidth: 560 }}>
          Choose the earliest hour for gift-add emails. Subscribe to people on
          Home under Email alerts. Delivery needs a site visit or the hourly
          cron after that hour.
        </p>

        <div className="panel" style={{ marginTop: 16, maxWidth: 560 }}>
          <div className="panel-head">Daily gift-add email</div>
          <div style={{ padding: 10 }}>
            <DigestPrefsForm
              csrf={csrf}
              prefs={prefs}
              timezones={digestTimezoneOptions()}
            />
          </div>
        </div>
      </main>
    </>
  );
}
