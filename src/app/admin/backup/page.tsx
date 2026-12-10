import Link from "next/link";
import { BackupDownloadButton } from "@/app/admin/backup/download-button";
import { SiteHeader } from "@/components/site-header";
import { requireAdmin } from "@/lib/admin";
import { ensureCsrfToken } from "@/lib/csrf";
import { sql } from "@/lib/db";
import { formatMdYTime } from "@/lib/dates";
import { totpEncryptionReady } from "@/lib/totp-crypto";

export default async function AdminBackupPage() {
  const admin = await requireAdmin();
  const csrf = await ensureCsrfToken();
  const last = await sql<{ created_at: string; bytes: number | null }>(
    `select created_at::text as created_at,
            (detail->>'bytes')::int as bytes
     from admin_audit_log
     where action = 'database_backup'
     order by created_at desc
     limit 1`,
  );
  const previous = last[0];
  const encryptionReady = totpEncryptionReady();

  return (
    <>
      <SiteHeader user={admin} />
      <main className="site-main">
        <p>
          <Link href="/admin">← Users</Link>
        </p>
        <h1 style={{ color: "#000080", fontSize: 20, marginTop: 8 }}>
          Admin · Database backup
        </h1>
        <p style={{ fontSize: 13, color: "#555", maxWidth: 640 }}>
          The host does not keep copies of this database. Download a SQL file
          of every table when you want a snapshot, and store that file
          somewhere private. It includes accounts, gifts, and sign-in data.
          Only operators can download it. Six downloads per hour.
        </p>
        <p style={{ fontSize: 13, color: "#555", maxWidth: 640 }}>
          {encryptionReady
            ? "Authenticator secrets in the file are encrypted. Restoring sign-in with an authenticator app needs the same encryption key that is set on this server."
            : "Authenticator encryption is not active on this server yet, so any authenticator secrets already saved are still in their previous form. New authenticator setup waits until that key is added."}
        </p>
        {previous ? (
          <p style={{ fontSize: 13 }}>
            Last download: {formatMdYTime(previous.created_at)}
            {previous.bytes
              ? ` · ${Math.max(1, Math.round(previous.bytes / 1024))} KB`
              : ""}
          </p>
        ) : (
          <p style={{ fontSize: 13 }}>No backup downloaded yet.</p>
        )}
        <BackupDownloadButton csrf={csrf} />
      </main>
    </>
  );
}
