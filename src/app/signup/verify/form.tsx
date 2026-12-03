"use client";

import Link from "next/link";
import { useActionState } from "react";
import {
  confirmSignupEmailAction,
  type AuthState,
} from "@/app/actions/auth";
import { CsrfField } from "@/components/csrf-field";

const initial: AuthState = {};

export function ConfirmEmailForm({ csrf }: { csrf: string }) {
  const [state, action, pending] = useActionState(
    confirmSignupEmailAction,
    initial,
  );

  const alreadyConfirmed =
    !!state.error && /already confirmed/i.test(state.error);

  return (
    <form action={action}>
      <CsrfField token={csrf} />
      {state.error ? (
        <p style={{ color: "#cc0000", fontWeight: 700 }}>{state.error}</p>
      ) : null}
      {alreadyConfirmed ? (
        <p style={{ fontSize: 13 }}>
          <Link href="/login">Sign in</Link>
          {" · "}
          <Link href="/signup/check-email">Need a new link?</Link>
        </p>
      ) : (
        <button
          type="submit"
          className="btn btn-primary"
          disabled={pending}
          style={{ marginTop: 8 }}
        >
          {pending ? "Confirming…" : "Confirm email"}
        </button>
      )}
    </form>
  );
}
