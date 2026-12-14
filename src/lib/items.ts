import { sql } from "./db";
import {
  canEditListItems,
  getListOwnerIds,
  hidesPurchaseSpoilers,
} from "./authz";
import {
  CATEGORY_IDENTITY_SQL,
  categoryIdentityKey,
  normalizeCategoryLabel,
} from "./category";
import { preferredFreeTextLabel } from "./free-text-label";
import { IS_NEW_GIFT_SQL } from "./new-gift";
import {
  SOURCE_IDENTITY_SQL,
  normalizeSourceLabel,
  sourceIdentityKey,
} from "./source";
import type { ItemView, SortDir, SortKey } from "./types";

type RawItem = {
  id: string;
  list_id: string;
  title: string;
  notes: string;
  url: string;
  price: string | null;
  category: string;
  source: string;
  quantity: number | null;
  image_url: string;
  display_date: string | null;
  restricted: boolean;
  created_by: string;
  created_at: string;
  updated_at: string;
  purchased_qty: number;
  added_date: string;
  is_new: boolean;
};

export type ItemFilters = {
  minPrice?: number | null;
  maxPrice?: number | null;
  category?: string | null;
  source?: string | null;
  sort?: SortKey;
  dir?: SortDir;
  q?: string | null;
  onlyNew?: boolean;
  /**
   * Shopper view only: drop gifts that are fully purchased.
   * Ignored for owners and editor view so purchase status cannot leak.
   */
  hideBought?: boolean;
  /** Editor view for someone with edit access: no purchase info, sees all items. */
  asEditor?: boolean;
};

function sortClause(sort: SortKey = "category", dir: SortDir = "asc"): string {
  const allowed: Record<SortKey, string> = {
    title: "i.title",
    price: "i.price",
    category: "i.category",
    display_date: "i.display_date",
  };
  const col = allowed[sort] ?? "i.category";
  const d = dir === "desc" ? "desc" : "asc";
  // Default (and category sorts): category, then alphabetical by title.
  // Other primary columns still break ties by title A→Z.
  if (sort === "category" || !allowed[sort]) {
    return `${CATEGORY_IDENTITY_SQL} ${d}, lower(i.title) asc`;
  }
  if (sort === "title") {
    return `lower(i.title) ${d}`;
  }
  // Postgres requires: column ASC|DESC NULLS LAST (not "nulls last" before ASC).
  if (sort === "price" || sort === "display_date") {
    return `${col} ${d} nulls last, lower(i.title) asc`;
  }
  return `${col} ${d}, lower(i.title) asc`;
}

export async function listVisibleItems(
  listId: string,
  viewerId: string,
  filters: ItemFilters = {},
): Promise<ItemView[]> {
  // Owners and anyone in the editor view manage gifts without purchase
  // spoilers (the owner may be sitting right next to them). Shoppers, including
  // a shopper/editor in shopper view, get the normal shopper view.
  const isOwner = await hidesPurchaseSpoilers(listId, viewerId);
  const editView =
    isOwner ||
    (filters.asEditor === true && (await canEditListItems(listId, viewerId)));
  const spoilerBlind = editView;
  const canEdit = editView;
  const ownerIds = await getListOwnerIds(listId);

  const params: unknown[] = [listId, viewerId];
  const where: string[] = ["i.list_id = $1", "i.deleted = false"];

  // Restricted: owners/editors always see; shoppers only if listed as viewer
  where.push(
    `(i.restricted = false or exists (
      select 1 from wish_list_owners o where o.list_id = i.list_id and o.user_id = $2
    ) ${
      editView
        ? `or exists (
      select 1 from list_access a
      where a.list_id = i.list_id and a.user_id = $2 and a.role in ('editor', 'editor_shopper')
    )`
        : ""
    } or exists (
      select 1 from item_viewers v where v.item_id = i.id and v.user_id = $2
    ))`,
  );

  // Show-to-others starting date: pure shoppers only see items that are due
  if (!canEdit) {
    where.push(`(i.display_date is null or i.display_date <= current_date)`);
  }

  if (filters.onlyNew) {
    where.push(`(${IS_NEW_GIFT_SQL})`);
  }
  // Fully bought: unlimited items with any purchase, or a cap that is used up.
  // A partial buy (1 of 3) stays visible. Owners and editor view never filter.
  if (filters.hideBought && !spoilerBlind) {
    where.push(
      `not (
        case
          when i.quantity is null then
            coalesce((select sum(p.quantity) from purchases p where p.item_id = i.id), 0) > 0
          else
            coalesce((select sum(p.quantity) from purchases p where p.item_id = i.id), 0) >= i.quantity
        end
      )`,
    );
  }
  if (filters.category != null) {
    if (filters.category === "") {
      where.push(`btrim(i.category) = ''`);
    } else {
      params.push(categoryIdentityKey(filters.category));
      where.push(`${CATEGORY_IDENTITY_SQL} = $${params.length}`);
    }
  }
  if (filters.minPrice != null && !Number.isNaN(filters.minPrice)) {
    params.push(filters.minPrice);
    where.push(`i.price >= $${params.length}`);
  }
  if (filters.maxPrice != null && !Number.isNaN(filters.maxPrice)) {
    params.push(filters.maxPrice);
    where.push(`i.price <= $${params.length}`);
  }
  if (filters.source) {
    params.push(sourceIdentityKey(filters.source));
    where.push(`${SOURCE_IDENTITY_SQL} = $${params.length}`);
  }
  if (filters.q) {
    params.push(`%${filters.q}%`);
    where.push(
      `(i.title ilike $${params.length} or i.notes ilike $${params.length} or i.category ilike $${params.length} or i.source ilike $${params.length})`,
    );
  }

  const order = sortClause(filters.sort, filters.dir);

  const rows = await sql<RawItem>(
    `select i.id, i.list_id, i.title, i.notes, i.url, i.price::text as price,
            i.category, i.source, i.quantity, i.image_url,
            i.display_date::text as display_date, i.restricted, i.created_by,
            i.created_at::text as created_at, i.updated_at::text as updated_at,
            to_char(i.created_at at time zone 'America/New_York', 'YYYY-MM-DD') as added_date,
            (${IS_NEW_GIFT_SQL}) as is_new,
            coalesce((select sum(p.quantity) from purchases p where p.item_id = i.id), 0)::int as purchased_qty
     from items i
     where ${where.join(" and ")}
     order by ${order}, i.created_at asc`,
    params,
  );

  const views: ItemView[] = [];
  for (const row of rows) {
    const purchased = Number(row.purchased_qty) || 0;
    const remaining =
      row.quantity == null ? null : Math.max(0, row.quantity - purchased);
    const isTaken =
      row.quantity == null ? purchased > 0 : remaining !== null && remaining <= 0;

    let iBought = false;
    if (!spoilerBlind) {
      const mine = await sql<{ qty: number }>(
        `select coalesce(sum(quantity), 0)::int as qty from purchases
         where item_id = $1 and buyer_user_id = $2`,
        [row.id, viewerId],
      );
      iBought = (mine[0]?.qty ?? 0) > 0;
    }

    const view: ItemView = {
      ...row,
      purchased_qty: spoilerBlind ? 0 : purchased,
      remaining: spoilerBlind ? row.quantity : remaining,
      is_taken: spoilerBlind ? false : isTaken,
      i_bought: spoilerBlind ? false : iBought,
    };

    // Owners/editors see who can view restricted items (not buyers)
    if (canEdit && row.restricted) {
      const viewers = await sql<{ display_name: string }>(
        `select u.display_name from item_viewers v
         join users u on u.id = v.user_id
         where v.item_id = $1
         order by u.display_name`,
        [row.id],
      );
      view.viewer_names = viewers.map((v) => v.display_name);
    }

    // Never expose buyer identity to owners/editors via this payload
    void ownerIds;
    views.push(view);
  }

  return views;
}

/**
 * Prefer an already-used spelling on this list when the typed category matches
 * only by case/whitespace, so variants collapse instead of proliferating.
 * Existing rows are re-normalized so all-lower / all-upper labels upgrade to
 * Proper Case while intentional mixed case is kept.
 */
export async function resolveListCategory(
  listId: string,
  raw: string,
): Promise<string> {
  const cleaned = normalizeCategoryLabel(raw);
  if (!cleaned) return "";
  const key = categoryIdentityKey(cleaned);
  const rows = await sql<{ category: string; n: number }>(
    `select btrim(regexp_replace(category, '\\s+', ' ', 'g')) as category,
            count(*)::int as n
     from items
     where list_id = $1
       and deleted = false
       and lower(btrim(regexp_replace(category, '\\s+', ' ', 'g'))) = $2
     group by 1
     order by n desc, category asc
     limit 1`,
    [listId, key],
  );
  return rows[0] ? normalizeCategoryLabel(rows[0].category) : cleaned;
}

/**
 * Prefer an already-used store spelling on this list when the typed/inferred
 * source matches only by case/whitespace. Re-normalize so Proper Case is the
 * default and known brand spellings stay canonical.
 */
export async function resolveListSource(
  listId: string,
  raw: string,
): Promise<string> {
  const cleaned = normalizeSourceLabel(raw);
  if (!cleaned) return "";
  const key = sourceIdentityKey(cleaned);
  const rows = await sql<{ source: string; n: number }>(
    `select btrim(regexp_replace(source, '\\s+', ' ', 'g')) as source,
            count(*)::int as n
     from items
     where list_id = $1
       and deleted = false
       and lower(btrim(regexp_replace(source, '\\s+', ' ', 'g'))) = $2
     group by 1
     order by n desc, source asc
     limit 1`,
    [listId, key],
  );
  return rows[0] ? normalizeSourceLabel(rows[0].source) : cleaned;
}
export async function categoryToc(
  listId: string,
  viewerId: string,
  asEditor = false,
): Promise<{ category: string; count: number }[]> {
  const items = await listVisibleItems(listId, viewerId, { asEditor });
  // key → { preferred label, label tallies, total count }
  const map = new Map<
    string,
    { labels: Map<string, number>; count: number }
  >();
  for (const item of items) {
    const key = categoryIdentityKey(item.category);
    const label = normalizeCategoryLabel(item.category);
    const bucket = map.get(key) ?? { labels: new Map(), count: 0 };
    const display = label || "Uncategorized";
    bucket.labels.set(display, (bucket.labels.get(display) ?? 0) + 1);
    bucket.count += 1;
    map.set(key, bucket);
  }
  return [...map.entries()]
    .map(([, bucket]) => ({
      category: preferredFreeTextLabel(bucket.labels) || "Uncategorized",
      count: bucket.count,
    }))
    .sort((a, b) => a.category.localeCompare(b.category));
}

/** Store names for the filter dropdown — same visibility rules as the list. */
export async function listVisibleSources(
  listId: string,
  viewerId: string,
  asEditor = false,
): Promise<string[]> {
  const items = await listVisibleItems(listId, viewerId, { asEditor });
  const map = new Map<string, Map<string, number>>();
  for (const item of items) {
    const label = normalizeSourceLabel(item.source ?? "");
    if (!label) continue;
    const key = label.toLowerCase();
    const labels = map.get(key) ?? new Map<string, number>();
    labels.set(label, (labels.get(label) ?? 0) + 1);
    map.set(key, labels);
  }
  return [...map.values()]
    .map((labels) => preferredFreeTextLabel(labels) || "")
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));
}
