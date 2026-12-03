import Link from "next/link";
import { redirect } from "next/navigation";
import { SiteHeader } from "@/components/site-header";
import { ensureCsrfToken } from "@/lib/csrf";
import { readVerifyTokenCookie } from "@/lib/email-verify";
import { getCurrentUser } from "@/lib/session";
import { ConfirmEmailForm } from "./form";

/**
 * Email links land with ?token= once; middleware stashes the token in an
 * httpOnly cookie and strips the query. Confirmation is a deliberate POST
 * so email scanners / prefetch GETs cannot burn the one-time token.
 */
export default async function SignupVerifyPage() {
  const user = await getCurrentUser();
  if (user) redirect("/dashboard");

  const token = await readVerifyTokenCookie();
  const hasToken = token.length >= 20 && token.length <= 200;
  const csrf = await ensureCsrfToken();

  return (
    <>
      <SiteHeader user={null} />
      <main className="site-main">
        <p className="brand-title" style={{ fontSize: 22, marginBottom: 12 }}>
          Confirm your email
        </p>
        {hasToken ? (
          <div className="panel" style={{ padding: 16, maxWidth: 360 }}>
            <p style={{ marginTop: 0, maxWidth: 420 }}>
              Click below to finish creating your Ace McKilty account.
            </p>
            <ConfirmEmailForm csrf={csrf} />
          </div>
        ) : (
          <div className="panel" style={{ padding: 16, maxWidth: 360 }}>
            <p style={{ fontWeight: 700, color: "#cc0000" }}>
              This confirmation link is invalid or expired.
            </p>
            <p style={{ fontSize: 13 }}>
              <Link href="/signup/check-email">Request a new confirmation link</Link>
              {" · "}
              <Link href="/login">Log in</Link>
            </p>
          </div>
        )}
      </main>
    </>
  );
}
