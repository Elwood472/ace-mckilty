"use client";

import { useState, type FormEvent } from "react";

export function BackupDownloadButton({ csrf }: { csrf: string }) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      const body = new FormData();
      body.set("csrf", csrf);
      const response = await fetch("/api/admin/backup", {
        method: "POST",
        body,
      });
      if (!response.ok) {
        setError((await response.text()) || "Could not build the backup.");
        return;
      }
      const blob = await response.blob();
      const header = response.headers.get("Content-Disposition") ?? "";
      const match = /filename="([a-z0-9.-]+)"/i.exec(header);
      const filename = match?.[1] ?? "ace-mckilty-backup.sql";
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch {
      setError("Could not build the backup. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit}>
      {error ? (
        <p style={{ color: "#a00", fontSize: 13 }} role="alert">
          {error}
        </p>
      ) : null}
      <button type="submit" className="btn btn-primary" disabled={pending}>
        {pending ? "Preparing backup…" : "Download SQL backup"}
      </button>
    </form>
  );
}
