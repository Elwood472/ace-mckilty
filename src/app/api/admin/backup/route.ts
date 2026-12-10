import { isProvisionedAdmin, writeAdminAudit } from "@/lib/admin";
import { assertCsrf } from "@/lib/csrf";
import { sql } from "@/lib/db";
import { BackupTooLargeError, buildDatabaseBackup } from "@/lib/db-export";
import { checkRateLimit } from "@/lib/rate-limit";
import { getCurrentUser } from "@/lib/session";
import { getUserTwoFactor, userNeedsTwoFactor } from "@/lib/two-factor";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function text(body: string, status: number): Response {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/** Operator-only POST. Downloads every public table as SQL. */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return text("Unauthorized", 401);

  const flags = await getUserTwoFactor(user.id);
  if (!flags || !userNeedsTwoFactor(flags)) return text("Unauthorized", 401);
  if (!isProvisionedAdmin(user)) return text("Not found", 404);

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return text("Invalid request", 400);
  }
  try {
    await assertCsrf(form.get("csrf"));
  } catch {
    return text("Invalid request. Refresh and try again.", 403);
  }

  const allowed = await checkRateLimit(`admin-backup:${user.id}`, {
    maxHits: 6,
    windowMs: 60 * 60 * 1000,
  });
  if (!allowed) return text("Too many backups. Try again in an hour.", 429);

  try {
    const backup = await buildDatabaseBackup(sql);
    await writeAdminAudit({
      actorId: user.id,
      action: "database_backup",
      detail: {
        bytes: backup.bytes,
        tables: backup.tables,
      },
    });
    const day = new Date().toISOString().slice(0, 10);
    return new Response(backup.sqlText, {
      status: 200,
      headers: {
        "Content-Type": "application/sql; charset=utf-8",
        "Content-Disposition": `attachment; filename="ace-mckilty-backup-${day}.sql"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
      },
    });
  } catch (error) {
    console.error(
      "[backup] failed",
      error instanceof BackupTooLargeError ? "too_large" : "error",
    );
    if (error instanceof BackupTooLargeError) {
      return text("Backup is too large to download in one file.", 413);
    }
    return text("Could not build the backup. Try again.", 500);
  }
}
