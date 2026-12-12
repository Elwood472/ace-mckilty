"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { touchLastActive } from "@/lib/activity";
import { sql, withTransaction } from "@/lib/db";
import { assertCsrf } from "@/lib/csrf";
import { requireUser } from "@/lib/session";
import {
  filterListAccessViewerIds,
  hidesPurchaseSpoilers,
  requireCanEditListItems,
  requireListViewer,
} from "@/lib/authz";
import { resolveSource } from "@/lib/source";
import { autofillFromGiftUrl, type AutofillResult } from "@/lib/autofill";
import { resolveListCategory, resolveListSource } from "@/lib/items";
import { normalizeStoredHttpUrl } from "@/lib/url-safety";
import { checkRateLimit } from "@/lib/rate-limit";
import { checkClientIpRateLimit } from "@/lib/client-ip";

function s(fd: FormData, key: string): string {
  const v = fd.get(key);
  return typeof v === "string" ? v.trim() : "";
}

export type ActionState = { error?: string; ok?: string };

export async function autofillItemFromUrl(
  url: string,
  csrf?: string,
): Promise<AutofillResult> {
  try {
    await assertCsrf(csrf ?? null);
  } catch {
    return { warning: "Invalid request. Refresh and try again." };
  }
  const user = await requireUser();
  // Per-user + per-IP only — no shared global that one account can burn for everyone.
  // Missing IP fails closed (no shared "unknown" bucket).
  if (
    !(await checkRateLimit(`autofill:${user.id}`, {
      maxHits: 8,
      windowMs: 15 * 60 * 1000,
    })) ||
    !(await checkClientIpRateLimit("autofill-ip", {
      maxHits: 20,
      windowMs: 15 * 60 * 1000,
    })) ||
    !(await checkRateLimit(`autofill-day:${user.id}`, {
      maxHits: 40,
      windowMs: 24 * 60 * 60 * 1000,
    }))
  ) {
    return { warning: "Too many auto-fill attempts. Try again later." };
  }
  return autofillFromGiftUrl(url);
}

async function revalidateList(listId: string) {
  revalidatePath(`/lists/${listId}`);
  revalidatePath(`/lists/${listId}/add`);
  revalidatePath("/dashboard");
}

async function revalidateItemEdit(listId: string, itemId: string) {
  await revalidateList(listId);
  revalidatePath(`/lists/${listId}/items/${itemId}/edit`);
}

export async function createItem(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    await assertCsrf(formData.get("csrf"));
    const user = await requireUser();
    const listId = s(formData, "listId");
    await requireCanEditListItems(listId, user.id);

    const title = s(formData, "title");
    if (!title) return { error: "Title is required." };

    const notes = s(formData, "notes");
    const urlRaw = s(formData, "url");
    const url = normalizeStoredHttpUrl(urlRaw);
    if (urlRaw && !url) {
      return { error: "Gift link must be a full http(s) URL." };
    }
    const category = await resolveListCategory(listId, s(formData, "category"));
    const source = await resolveListSource(
      listId,
      resolveSource(s(formData, "source"), url),
    );
    const imageUrlRaw = s(formData, "imageUrl");
    const imageUrl = normalizeStoredHttpUrl(imageUrlRaw);
    if (imageUrlRaw && !imageUrl) {
      return { error: "Image URL must be a full http(s) URL." };
    }
    const displayDate = s(formData, "displayDate") || null;
    const priceRaw = s(formData, "price");
    const qtyMode = s(formData, "qtyMode");
    const qtyRaw = s(formData, "quantity");
    const restricted = s(formData, "restricted") === "on";
    const viewerIds = formData
      .getAll("viewerIds")
      .filter((v): v is string => typeof v === "string" && v.length > 0);

    let quantity: number | null = 1;
    if (qtyMode === "unlimited") quantity = null;
    else if (qtyMode === "n") {
      const n = Number(qtyRaw);
      if (!Number.isInteger(n) || n < 1) {
        return { error: "Quantity must be a positive whole number." };
      }
      quantity = n;
    }

    let price: number | null = null;
    if (priceRaw) {
      price = Number(priceRaw);
      if (Number.isNaN(price) || price < 0) return { error: "Invalid price." };
    }

    const rows = await sql<{ id: string }>(
      `insert into items (
         list_id, title, notes, url, price, category, source, quantity,
         image_url, display_date, restricted, created_by
       ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       returning id`,
      [
        listId,
        title,
        notes,
        url,
        price,
        category,
        source,
        quantity,
        imageUrl,
        displayDate,
        restricted,
        user.id,
      ],
    );

    if (restricted) {
      const allowed = await filterListAccessViewerIds(listId, viewerIds);
      for (const vid of allowed) {
        await sql(
          `insert into item_viewers (item_id, user_id) values ($1, $2)
           on conflict do nothing`,
          [rows[0].id, vid],
        );
      }
    }

    await touchLastActive(user.id);
    await revalidateList(listId);
    return { ok: "Item added." };
  } catch (e) {
    if (
      e instanceof Error &&
      (e.message === "UNAUTHORIZED" || e.message === "FORBIDDEN")
    ) {
      return { error: "Not allowed." };
    }
    return { error: "Could not add item." };
  }
}

export async function updateItem(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  let listId = "";
  try {
    await assertCsrf(formData.get("csrf"));
    const user = await requireUser();
    const itemId = s(formData, "itemId");
    const items = await sql<{ list_id: string }>(
      "select list_id from items where id = $1",
      [itemId],
    );
    if (!items.length) return { error: "Item not found." };
    listId = items[0].list_id;
    await requireCanEditListItems(listId, user.id);

    const title = s(formData, "title");
    if (!title) return { error: "Title is required." };
    const notes = s(formData, "notes");
    const urlRaw = s(formData, "url");
    const url = normalizeStoredHttpUrl(urlRaw);
    if (urlRaw && !url) {
      return { error: "Gift link must be a full http(s) URL." };
    }
    const category = await resolveListCategory(listId, s(formData, "category"));
    const source = await resolveListSource(
      listId,
      resolveSource(s(formData, "source"), url),
    );
    const imageUrlRaw = s(formData, "imageUrl");
    const imageUrl = normalizeStoredHttpUrl(imageUrlRaw);
    if (imageUrlRaw && !imageUrl) {
      return { error: "Image URL must be a full http(s) URL." };
    }
    const displayDate = s(formData, "displayDate") || null;
    const priceRaw = s(formData, "price");
    const qtyMode = s(formData, "qtyMode");
    const qtyRaw = s(formData, "quantity");
    const restricted = s(formData, "restricted") === "on";
    const viewerIds = formData
      .getAll("viewerIds")
      .filter((v): v is string => typeof v === "string" && v.length > 0);

    let quantity: number | null = 1;
    if (qtyMode === "unlimited") quantity = null;
    else if (qtyMode === "n") {
      const n = Number(qtyRaw);
      if (!Number.isInteger(n) || n < 1) {
        return { error: "Quantity must be a positive whole number." };
      }
      quantity = n;
    }

    let price: number | null = null;
    if (priceRaw) {
      price = Number(priceRaw);
      if (Number.isNaN(price) || price < 0) return { error: "Invalid price." };
    }

    await sql(
      `update items set
         title = $1, notes = $2, url = $3, price = $4, category = $5,
         source = $6, quantity = $7, image_url = $8, display_date = $9,
         restricted = $10, updated_at = now()
       where id = $11`,
      [
        title,
        notes,
        url,
        price,
        category,
        source,
        quantity,
        imageUrl,
        displayDate,
        restricted,
        itemId,
      ],
    );

    await sql("delete from item_viewers where item_id = $1", [itemId]);
    if (restricted) {
      const allowed = await filterListAccessViewerIds(listId, viewerIds);
      for (const vid of allowed) {
        await sql(
          `insert into item_viewers (item_id, user_id) values ($1, $2)
           on conflict do nothing`,
          [itemId, vid],
        );
      }
    }

    await touchLastActive(user.id);
    await revalidateItemEdit(listId, itemId);
  } catch {
    return { error: "Could not update item." };
  }
  redirect(`/lists/${listId}?mode=edit`);
}

export async function deleteItem(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    await assertCsrf(formData.get("csrf"));
    const user = await requireUser();
    const itemId = s(formData, "itemId");
    const items = await sql<{ list_id: string }>(
      "select list_id from items where id = $1",
      [itemId],
    );
    if (!items.length) return { error: "Item not found." };
    await requireCanEditListItems(items[0].list_id, user.id);
    await sql(
      `update items set deleted = true, deleted_at = now(), updated_at = now()
       where id = $1`,
      [itemId],
    );
    await touchLastActive(user.id);
    await revalidateList(items[0].list_id);
    revalidatePath("/removed");
    return { ok: "Item removed (can put back from Removed)." };
  } catch {
    return { error: "Could not remove item." };
  }
}

export async function restoreItem(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    await assertCsrf(formData.get("csrf"));
    const user = await requireUser();
    const itemId = s(formData, "itemId");
    const items = await sql<{ list_id: string }>(
      "select list_id from items where id = $1 and deleted = true",
      [itemId],
    );
    if (!items.length) return { error: "Item not found." };
    await requireCanEditListItems(items[0].list_id, user.id);
    await sql(
      `update items set deleted = false, deleted_at = null, updated_at = now()
       where id = $1`,
      [itemId],
    );
    await touchLastActive(user.id);
    await revalidateList(items[0].list_id);
    revalidatePath("/removed");
    return { ok: "Put back on your list." };
  } catch {
    return { error: "Could not put item back." };
  }
}

export async function purgeRemovedItem(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    await assertCsrf(formData.get("csrf"));
    const user = await requireUser();
    const itemId = s(formData, "itemId");
    const items = await sql<{ list_id: string }>(
      "select list_id from items where id = $1 and deleted = true",
      [itemId],
    );
    if (!items.length) return { error: "Item not found." };
    await requireCanEditListItems(items[0].list_id, user.id);
    await sql(
      `update items set user_purged = true, updated_at = now() where id = $1`,
      [itemId],
    );
    await touchLastActive(user.id);
    revalidatePath("/removed");
    return { ok: "Purged from removed list." };
  } catch {
    return { error: "Could not purge item." };
  }
}

export async function purgeBoughtItem(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    await assertCsrf(formData.get("csrf"));
    const user = await requireUser();
    const purchaseId = s(formData, "purchaseId");
    const rows = await sql(
      `update purchases set buyer_purged = true
       where id = $1 and buyer_user_id = $2
       returning id`,
      [purchaseId, user.id],
    );
    if (!rows.length) return { error: "Not your purchase." };
    await touchLastActive(user.id);
    revalidatePath("/bought");
    return { ok: "Cleared from gifts you bought." };
  } catch {
    return { error: "Could not purge." };
  }
}

/** Buyer-only: track whether you physically received a gift you marked bought. */
export async function setBoughtReceived(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    await assertCsrf(formData.get("csrf"));
    const user = await requireUser();
    const purchaseId = s(formData, "purchaseId");
    const received = s(formData, "received") === "1";
    const rows = await sql(
      `update purchases set buyer_received = $3
       where id = $1 and buyer_user_id = $2 and buyer_purged = false
       returning id`,
      [purchaseId, user.id, received],
    );
    if (!rows.length) return { error: "Not your purchase." };
    await touchLastActive(user.id);
    revalidatePath("/bought");
    return { ok: received ? "Marked received." : "Cleared received." };
  } catch {
    return { error: "Could not update received." };
  }
}

export async function markPurchased(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    await assertCsrf(formData.get("csrf"));
    const user = await requireUser();
    const itemId = s(formData, "itemId");
    const qtyRaw = s(formData, "quantity") || "1";
    const claimQty = Number(qtyRaw);
    if (!Number.isInteger(claimQty) || claimQty < 1) {
      return { error: "Invalid quantity." };
    }

    const items = await sql<{
      id: string;
      list_id: string;
      quantity: number | null;
      restricted: boolean;
      deleted: boolean;
      display_date: string | null;
    }>(
      `select id, list_id, quantity, restricted, deleted,
              display_date::text as display_date
       from items where id = $1`,
      [itemId],
    );
    if (!items.length) return { error: "Item not found." };
    const item = items[0];

    await requireListViewer(item.list_id, user.id);

    if (await hidesPurchaseSpoilers(item.list_id, user.id)) {
      return {
        error:
          "You cannot mark items purchased on a list you own or help edit.",
      };
    }

    // Same visibility rules as listVisibleItems for shoppers.
    if (item.deleted) return { error: "Item not found." };
    if (item.display_date) {
      const today = new Date().toISOString().slice(0, 10);
      if (item.display_date > today) return { error: "Item not found." };
    }

    if (item.restricted) {
      const allowed = await sql(
        "select 1 from item_viewers where item_id = $1 and user_id = $2",
        [itemId, user.id],
      );
      if (!allowed.length) return { error: "You cannot see this item." };
    }

    const result = await withTransaction(async (query) => {
      const locked = await query<{ quantity: number | null; deleted: boolean }>(
        "select quantity, deleted from items where id = $1 for update",
        [itemId],
      );
      if (!locked.length || locked[0].deleted) {
        return { error: "Item not found." } as const;
      }

      const purchased = await query<{ total: number }>(
        `select coalesce(sum(quantity), 0)::int as total from purchases where item_id = $1`,
        [itemId],
      );
      const taken = Number(purchased[0]?.total ?? 0);
      const max = locked[0].quantity;

      if (max != null) {
        const remaining = max - taken;
        if (remaining < claimQty) {
          return {
            error:
              remaining <= 0
                ? "Already taken — someone else claimed the last one."
                : `Only ${remaining} left.`,
          } as const;
        }
      }

      await query(
        `insert into purchases (item_id, buyer_user_id, quantity)
         values ($1, $2, $3)`,
        [itemId, user.id, claimQty],
      );
      return { ok: "Marked as purchased." } as const;
    });

    if (result.ok) await touchLastActive(user.id);
    await revalidateList(item.list_id);
    return result;
  } catch (e) {
    if (
      e instanceof Error &&
      (e.message === "UNAUTHORIZED" || e.message === "FORBIDDEN")
    ) {
      return { error: "Not allowed." };
    }
    return { error: "Could not mark purchased." };
  }
}

export async function unpurchase(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    await assertCsrf(formData.get("csrf"));
    const user = await requireUser();
    const itemId = s(formData, "itemId");
    const items = await sql<{ list_id: string }>(
      "select list_id from items where id = $1",
      [itemId],
    );
    if (!items.length) return { error: "Item not found." };

    if (await hidesPurchaseSpoilers(items[0].list_id, user.id)) {
      return { error: "Not allowed." };
    }

    await requireListViewer(items[0].list_id, user.id);

    await sql(
      "delete from purchases where item_id = $1 and buyer_user_id = $2",
      [itemId, user.id],
    );
    await touchLastActive(user.id);
    await revalidateList(items[0].list_id);
    return { ok: "Purchase cleared." };
  } catch {
    return { error: "Could not clear purchase." };
  }
}
