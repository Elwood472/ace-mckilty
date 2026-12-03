import Link from "next/link";
import { SiteHeader } from "@/components/site-header";
import { ensureCsrfToken } from "@/lib/csrf";
import {
  readPendingSignupEmail,
  readStubVerifyUrl,
} from "@/lib/email-verify";
import { getCurrentUser } from "@/lib/session";
import { redirect } from "next/navigation";
import { ResendVerifyForm } from "./form";

export default async function SignupCheckEmailPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; sent?: string }>;
}) {
  const user = await getCurrentUser();
  if (user) redirect("/dashboard");

  const sp = await searchParams;
  const linkError = sp.error === "1";
  const justSent = sp.sent === "1";
  const csrf = await ensureCsrfToken();
  const pendingEmail = await readPendingSignupEmail();
  const stubUrl = await readStubVerifyUrl();

  return (
    <>
      <SiteHeader user={null} />
      <main className="site-main">
        <p className="brand-title" style={{ fontSize: 22, marginBottom: 12 }}>
          Confirm your email
        </p>
        {justSent ? (
          <p style={{ color: "#060", fontWeight: 700, maxWidth: 420 }}>
            If that address still needs confirming, we sent another link.
            Check your inbox and spam folder. Open the newest email, then
            click <b>Confirm email</b> on the page it opens. If you already
            confirmed, try{" "}
            <Link href="/login">signing in</Link>.
          </p>
        ) : linkError ? (
          <p style={{ color: "#cc0000", fontWeight: 700, maxWidth: 420 }}>
            That confirmation link is invalid or expired. Request a new one
            below, or try{" "}
            <Link href="/login">signing in</Link> if you already confirmed.
          </p>
        ) : (
          <p style={{ maxWidth: 420, marginBottom: 12 }}>
            We sent a confirmation link
            {pendingEmail ? (
              <>
                {" "}
                to <b>{pendingEmail}</b>
              </>
            ) : null}
            . Open it, then click <b>Confirm email</b> to finish creating your
            account. The link expires in 24 hours.
          </p>
        )}
        {stubUrl ? (
          <p style={{ fontSize: 12, color: "#555", maxWidth: 480 }}>
            Local stub link: <Link href={stubUrl}>{stubUrl}</Link>
          </p>
        ) : null}
        <div className="panel" style={{ padding: 16, maxWidth: 360, marginTop: 12 }}>
          <ResendVerifyForm csrf={csrf} defaultEmail={pendingEmail} />
        </div>
        <p style={{ marginTop: 12, fontSize: 12 }}>
          <Link href="/login">← Back to login</Link>
        </p>
      </main>
    </>
  );
}
