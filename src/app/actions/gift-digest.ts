"use server";

import { revalidatePath } from "next/cache";
import { assertCsrf } from "@/lib/csrf";
import {
  saveDigestPrefs,
  setDigestSubscription,
} from "@/lib/gift-digest";
import { requireAppUser } from "@/lib/session";

export type DigestActionState = { error?: string; ok?: string };

function formString(fd: FormData, key: string): string {
  const v = fd.get(key);
  return typeof v === "string" ? v.trim() : "";
}

export async function toggleDigestSubscriptionAction(
  _prev: DigestActionState,
  formData: FormData,
): Promise<DigestActionState> {
  try {
    await assertCsrf(formData.get("csrf"));
  } catch {
    return { error: "Invalid request. Refresh and try again." };
  }

  try {
    const user = await requireAppUser();
    const personId = formString(formData, "personId");
    const subscribe = formString(formData, "subscribe") === "1";
    if (!personId) return { error: "Missing person." };
    const result = await setDigestSubscription({
      subscriberId: user.id,
      personId,
      subscribe,
    });
    revalidatePath("/dashboard");
    return result;
  } catch (e) {
    if (e instanceof Error && e.message === "UNAUTHORIZED") {
      return { error: "Sign in required." };
    }
    return { error: "Could not update subscription." };
  }
}

export async function saveDigestPrefsAction(
  _prev: DigestActionState,
  formData: FormData,
): Promise<DigestActionState> {
  try {
    await assertCsrf(formData.get("csrf"));
  } catch {
    return { error: "Invalid request. Refresh and try again." };
  }

  try {
    const user = await requireAppUser();
    const timezone = formString(formData, "timezone") || "America/New_York";
    const sendHour = Number(formString(formData, "sendHour"));
    const birthdayLeadDays = Number(formString(formData, "birthdayLeadDays"));
    const christmasWindow = formData.get("christmasWindow") === "on";
    const yearRound = formData.get("yearRound") === "on";
    if (!Number.isFinite(sendHour) || !Number.isFinite(birthdayLeadDays)) {
      return { error: "Check your digest settings numbers." };
    }
    const result = await saveDigestPrefs({
      userId: user.id,
      timezone,
      sendHour: Math.trunc(sendHour),
      birthdayLeadDays: Math.trunc(birthdayLeadDays),
      christmasWindow,
      yearRound,
    });
    revalidatePath("/settings");
    revalidatePath("/dashboard");
    return result;
  } catch (e) {
    if (e instanceof Error && e.message === "UNAUTHORIZED") {
      return { error: "Sign in required." };
    }
    return { error: "Could not save digest settings." };
  }
}
