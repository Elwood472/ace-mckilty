import Link from "next/link";
import type { User } from "@/lib/types";
import { signOut } from "@/app/actions/auth";
import { CsrfField } from "@/components/csrf-field";
import { QuietWaves } from "@/components/quiet-waves";
import { ensureCsrfToken } from "@/lib/csrf";
import { kickDueGiftDigests } from "@/lib/gift-digest";
import { pickHeaderBanner } from "@/lib/header-banner";

/**
 * Gift Registry chrome under Ace McKilty.
 * Brand mark links to the public hub (`/`); Gift Registry home is `/gifts` or `/dashboard`.
 *
 * Header art: small transparent cutout on the header/page border.
 * Random from the default pool; holiday sets override when they have images.
 */
export async function SiteHeader({
  user,
  app = "gifts",
}: {
  user: User | null;
  /** Which Ace McKilty app this page belongs to (chrome label). */
  app?: "gifts";
}) {
  const giftsHome = user ? "/dashboard" : "/gifts";
  const csrf = user ? await ensureCsrfToken() : "";
  const banner = pickHeaderBanner();
  // Any signed-in page can release digests that became due after send_hour.
  if (user) kickDueGiftDigests();

  return (
    <>
      <QuietWaves />
      <header className="site-header">
        <div className="site-header-row">
          <div className="site-header-left">
            <div className="site-header-brand">
              <Link
                href="/"
                aria-label="Ace McKilty home"
                style={{ textDecoration: "none" }}
              >
                <div
                  aria-hidden
                  className="site-header-mark"
                >
                  AM
                </div>
              </Link>
              <div style={{ lineHeight: 1.2 }}>
                <Link
                  href="/"
                  className="brand-title site-header-brand-title"
                >
                  Ace McKilty
                </Link>
                {app === "gifts" ? (
                  <Link href={giftsHome} className="site-header-app-link">
                    Gift Registry
                  </Link>
                ) : null}
              </div>
            </div>

            <div className="site-header-banner" aria-hidden="true">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={banner.src}
                alt=""
                width={160}
                height={72}
              />
            </div>
          </div>

          <nav className="site-header-nav" aria-label="Account">
            {user ? (
              <span className="site-header-nav-inner">
                <b className="site-header-user">{user.display_name}</b>
                <span className="site-header-nav-sep" aria-hidden>
                  ·
                </span>
                <Link href="/">Site</Link>
                <span className="site-header-nav-sep" aria-hidden>
                  ·
                </span>
                <Link href="/dashboard">Home</Link>
                <span className="site-header-nav-sep" aria-hidden>
                  ·
                </span>
                <Link href="/settings">Settings</Link>
                <span className="site-header-nav-sep" aria-hidden>
                  ·
                </span>
                <Link href="/profile/security">Security</Link>
                <span className="site-header-nav-sep" aria-hidden>
                  ·
                </span>
                <Link href="/faq">FAQ</Link>
                <span className="site-header-nav-sep" aria-hidden>
                  ·
                </span>
                <form action={signOut} className="site-header-logout">
                  <CsrfField token={csrf} />
                  <button type="submit" className="btn">
                    Log Out
                  </button>
                </form>
              </span>
            ) : (
              <span className="site-header-nav-inner">
                <Link href="/">Site</Link>
                <span className="site-header-nav-sep" aria-hidden>
                  ·
                </span>
                <Link href="/faq">FAQ</Link>
                <span className="site-header-nav-sep" aria-hidden>
                  ·
                </span>
                <Link href="/login">Sign in</Link>
                <span className="site-header-nav-sep" aria-hidden>
                  ·
                </span>
                <Link href="/signup">Create account</Link>
              </span>
            )}
          </nav>
        </div>
      </header>
    </>
  );
}
