"use server";

import { revalidatePath } from "next/cache";
import { getSession } from "@/lib/auth";
import { brandConfigInput, saveBrandConfig } from "@/lib/ops/brands";

export interface SaveState {
  ok?: boolean;
  error?: string;
  savedAt?: string;
}

export async function saveBrand(_prev: SaveState, form: FormData): Promise<SaveState> {
  if (!(await getSession())) return { error: "Your session expired. Sign in again." };
  const parsed = brandConfigInput.safeParse({
    brand: form.get("brand"),
    displayName: form.get("displayName"),
    tone: form.get("tone"),
    allowedActions: {
      reattempt: form.get("action_reattempt") === "on",
      address_update: form.get("action_address_update") === "on",
      prepaid: form.get("action_prepaid") === "on",
      rto: form.get("action_rto") === "on",
    },
    languages: form.getAll("languages"),
    reminderAfterMinutes: form.get("reminderAfterMinutes"),
    handoffAfterReminderMinutes: form.get("handoffAfterReminderMinutes"),
    opsContact: form.get("opsContact"),
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { error: `${issue?.path.join(".") || "Input"}: ${issue?.message ?? "invalid"}` };
  }
  try {
    await saveBrandConfig(parsed.data);
  } catch (e) {
    console.error("[brands] save failed", e);
    return { error: "Couldn't save. Check the database connection and try again." };
  }
  revalidatePath("/ops/brands");
  return { ok: true, savedAt: new Date().toISOString() };
}
