import { sql } from "./db";
import { daysUntil, nextOccurrence } from "./dates";

export type BuyForPerson = {
  user_id: string;
  display_name: string;
  birthday: string | null;
  profile_modified_at: string | null;
  personal_list_id: string;
  last_added: string | null;
  last_modified: string | null;
  last_removed: string | null;
  next_birthday: string | null;
  days_until_birthday: number | null;
  /** Editor-only access: appears here but stays spoiler-blind on that list. */
  is_editor: boolean;
  /** Editor-shopper access: shops the list and can also edit it. */
  is_editor_shopper: boolean;
};

/** People whose personal lists you can open (shopper or editor access). */
export async function listPeopleToBuyFor(
  viewerId: string,
): Promise<BuyForPerson[]> {
  const rows = await sql<{
    user_id: string;
    display_name: string;
    birthday: string | null;
    profile_modified_at: string | null;
    personal_list_id: string;
    access_role: string;
  }>(
    `select u.id as user_id,
            u.display_name,
            u.birthday::text as birthday,
            u.profile_modified_at::text as profile_modified_at,
            l.id as personal_list_id,
            a.role as access_role
     from list_access a
     join wish_lists l on l.id = a.list_id and l.list_type = 'personal'
     join wish_list_owners o on o.list_id = l.id
     join users u on u.id = o.user_id
     where a.user_id = $1
       and o.user_id <> $1`,
    [viewerId],
  );

  const seen = new Set<string>();
  const unique = rows.filter((r) => {
    if (seen.has(r.user_id)) return false;
    seen.add(r.user_id);
    return true;
  });

  const enriched: BuyForPerson[] = [];
  for (const r of unique) {
    const activity = await sql<{
      last_added: string | null;
      last_modified: string | null;
      last_removed: string | null;
    }>(
      `select
         (select max(i.created_at)::text from items i
          where i.list_id = $1 and i.deleted = false) as last_added,
         (select max(i.updated_at)::text from items i
          where i.list_id = $1 and i.deleted = false) as last_modified,
         (select max(i.deleted_at)::text from items i
          where i.list_id = $1 and i.deleted = true) as last_removed`,
      [r.personal_list_id],
    );
    const next = nextOccurrence(r.birthday);
    const { access_role, ...person } = r;
    enriched.push({
      ...person,
      is_editor: access_role === "editor",
      is_editor_shopper: access_role === "editor_shopper",
      last_added: activity[0]?.last_added ?? null,
      last_modified: activity[0]?.last_modified ?? null,
      last_removed: activity[0]?.last_removed ?? null,
      next_birthday: next ? next.toISOString().slice(0, 10) : null,
      days_until_birthday: daysUntil(r.birthday),
    });
  }

  enriched.sort((a, b) => {
    const da = a.days_until_birthday ?? 9999;
    const db = b.days_until_birthday ?? 9999;
    if (da !== db) return da - db;
    return a.display_name.localeCompare(b.display_name);
  });

  return enriched;
}

export type EditableList = {
  list_id: string;
  list_title: string;
  owner_names: string;
  access_role: string;
};

/** Lists where you can manage gifts (editor-only people never see purchase status). */
export async function listListsYouEdit(
  userId: string,
): Promise<EditableList[]> {
  return sql<EditableList>(
    `select l.id as list_id,
            l.title as list_title,
            string_agg(u.display_name, ', ' order by u.display_name) as owner_names,
            a.role as access_role
     from list_access a
     join wish_lists l on l.id = a.list_id
     join wish_list_owners o on o.list_id = l.id
     join users u on u.id = o.user_id
     where a.user_id = $1
       and a.role in ('editor', 'editor_shopper')
     group by l.id, l.title, a.role
     order by lower(l.title)`,
    [userId],
  );
}

/**
 * True when the two users already share list access or co-ownership.
 * Pending access requests do NOT count (cannot force co-ownership).
 */
export async function arePeopleRelated(
  viewerId: string,
  otherId: string,
): Promise<boolean> {
  if (viewerId === otherId) return true;
  const rows = await sql(
    `select 1 where exists (
       -- viewer can see other's personal list
       select 1 from list_access a
       join wish_lists l on l.id = a.list_id and l.list_type = 'personal'
       join wish_list_owners o on o.list_id = l.id and o.user_id = $2
       where a.user_id = $1
     ) or exists (
       -- other can see viewer's personal list
       select 1 from list_access a
       join wish_lists l on l.id = a.list_id and l.list_type = 'personal'
       join wish_list_owners o on o.list_id = l.id and o.user_id = $1
       where a.user_id = $2
     ) or exists (
       -- co-owners on any list
       select 1 from wish_list_owners a
       join wish_list_owners b on b.list_id = a.list_id and b.user_id = $2
       where a.user_id = $1
     )`,
    [viewerId, otherId],
  );
  return rows.length > 0;
}
