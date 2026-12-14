import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { SiteHeader } from "@/components/site-header";
import { ensureCsrfToken } from "@/lib/csrf";
import { sql } from "@/lib/db";
import { requireAppUser } from "@/lib/session";
import {
  canEditListItems,
  canViewList,
  hidesPurchaseSpoilers,
  isListOwner,
  normalizeListAccessRole,
} from "@/lib/authz";
import { categoryIdentityKey } from "@/lib/category";
import { categoryToc, listVisibleItems, listVisibleSources } from "@/lib/items";
import { formatMd } from "@/lib/dates";
import type { SortDir, SortKey } from "@/lib/types";
import { AddItemForm, ItemTable, ListFilters } from "./list-client";
import {
  DecideRequestForm,
  InviteForm,
  RevokeAccessForm,
  SetAccessRoleForm,
} from "./sharing-forms";

type Props = {
  params: Promise<{ listId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function one(v: string | string[] | undefined): string {
  if (Array.isArray(v)) return v[0] ?? "";
  return v ?? "";
}

export default async function ListPage({ params, searchParams }: Props) {
  const { listId } = await params;
  const sp = await searchParams;
  const user = await requireAppUser();
  if (!(await canViewList(listId, user.id))) notFound();

  const lists = await sql<{
    id: string;
    title: string;
    list_type: string;
    anniversary: string | null;
  }>(
    `select id, title, list_type, anniversary::text as anniversary
     from wish_lists where id = $1`,
    [listId],
  );
  if (!lists.length) notFound();
  const list = lists[0];

  const owners = await sql<{ id: string; display_name: string }>(
    `select u.id, u.display_name
     from wish_list_owners o
     join users u on u.id = o.user_id
     where o.list_id = $1
     order by u.display_name`,
    [listId],
  );

  const owner = await isListOwner(listId, user.id);
  const canEditRole = await canEditListItems(listId, user.id);
  const editMode = owner || (canEditRole && one(sp.mode) === "edit");
  const canEdit = editMode;
  const modeQuery = editMode && !owner ? "mode=edit" : "";
  const hidePurchases =
    (await hidesPurchaseSpoilers(listId, user.id)) || editMode;
  const csrf = await ensureCsrfToken();

  const viewers = owner
    ? await sql<{
        id: string;
        display_name: string;
        email: string;
        role: string;
      }>(
        `select u.id, u.display_name, u.email, a.role
         from list_access a
         join users u on u.id = a.user_id
         where a.list_id = $1
         order by u.display_name`,
        [listId],
      )
    : [];

  // Members for restricted-gift pickers when adding above the list (owners + editors).
  const addFormMembers = canEdit
    ? owner
      ? viewers.map((v) => ({ id: v.id, display_name: v.display_name }))
      : await sql<{ id: string; display_name: string }>(
          `select u.id, u.display_name
           from list_access a
           join users u on u.id = a.user_id
           where a.list_id = $1
           order by u.display_name`,
          [listId],
        )
    : [];

  const pending = owner
    ? await sql<{
        id: string;
        display_name: string;
        email: string;
        created_at: string;
      }>(
        `select r.id, u.display_name, u.email, r.created_at::text as created_at
         from list_access_requests r
         join users u on u.id = r.requester_id
         where r.list_id = $1 and r.status = 'pending'
         order by r.created_at asc`,
        [listId],
      )
    : [];

  const invites = owner
    ? await sql<{
        email: string | null;
        token: string;
        created_at: string;
      }>(
        `select i.email, i.token, i.created_at::text as created_at
         from list_invites i
         where i.list_id = $1
           and i.accepted_at is null
           and i.expires_at > now()
           -- Hide invites for people who already own or can view this list.
           and not exists (
             select 1 from wish_list_owners o
             join users u on u.id = o.user_id
             where o.list_id = i.list_id
               and i.email is not null
               and lower(u.email) = lower(i.email)
           )
           and not exists (
             select 1 from list_access a
             join users u on u.id = a.user_id
             where a.list_id = i.list_id
               and i.email is not null
               and lower(u.email) = lower(i.email)
           )
         order by i.created_at desc
         limit 8`,
        [listId],
      )
    : [];

  const sort = (one(sp.sort) || "category") as SortKey;
  const dir = (one(sp.dir) || "asc") as SortDir;
  const categoryParam = one(sp.category);
  const category =
    categoryParam === ""
      ? null
      : categoryParam === "__none__"
        ? ""
        : categoryParam || null;
  const q = one(sp.q) || null;
  const minPrice = one(sp.minPrice) ? Number(one(sp.minPrice)) : null;
  const maxPrice = one(sp.maxPrice) ? Number(one(sp.maxPrice)) : null;
  const source = one(sp.source);
  const onlyNew = one(sp.new) === "1";
  // Shoppers (including shopper/editors in shopper view) can hide gifts that
  // are fully bought. Owners and editor view never see the control, and a
  // pasted query param does not filter their list.
  const showHideBought = !hidePurchases;
  const hideBought = showHideBought && one(sp.available) === "1";

  const items = await listVisibleItems(listId, user.id, {
    sort,
    dir,
    category,
    q,
    minPrice,
    maxPrice,
    source: source || null,
    onlyNew,
    hideBought,
    asEditor: editMode,
  });
  const toc = await categoryToc(listId, user.id, editMode);
  const sources = await listVisibleSources(listId, user.id, editMode);

  return (
    <>
      <SiteHeader user={user} />
      <main className="site-main">
        <p>
          <Link href="/dashboard">← Home</Link>
        </p>
        <h1 className="brand-title" style={{ fontSize: 22, marginTop: 8 }}>
          {list.title}
        </h1>
        <p>
          {list.list_type === "together" ? "Together list" : "Personal list"} ·{" "}
          {owners.map((o) => o.display_name).join(", ")}
          {list.anniversary ? ` · Anniversary ${formatMd(list.anniversary)}` : ""}
          {owner
            ? " · You own this list (purchase status is hidden from you)"
            : ""}
        </p>
        {!owner && canEditRole ? (
          <p style={{ marginTop: 6, marginBottom: 0 }}>
            {editMode ? (
              <>
                <b>Editor view</b> (purchase status is hidden here) ·{" "}
                <Link href={`/lists/${listId}`}>Switch to shopper view</Link>
              </>
            ) : (
              <>
                <b>Shopper view</b> ·{" "}
                <Link href={`/lists/${listId}?mode=edit`}>Switch to editor view</Link>
              </>
            )}
          </p>
        ) : null}
        {canEdit ? (
          <p style={{ marginTop: 10, marginBottom: 0 }}>
            <a
              href="#add-gift"
              className="btn btn-primary"
              style={{ textDecoration: "none" }}
            >
              Add a gift
            </a>
            <span style={{ marginLeft: 14, fontSize: 12, color: "#666" }}>
              <Link href="/removed">Removed gifts</Link>
            </span>
          </p>
        ) : null}

        <div style={{ display: "flex", gap: 20, flexWrap: "wrap", marginTop: 14 }}>
          <div style={{ flex: "1 1 560px", minWidth: 0 }}>
            <div className="panel" style={{ width: "100%", marginBottom: 12 }}>
              <div className="panel-head">Categories</div>
              <div style={{ padding: 8 }}>
                <ul style={{ margin: 0, paddingLeft: 16 }}>
                  <li>
                    <Link href={`/lists/${listId}${modeQuery ? `?${modeQuery}` : ""}`}>
                      {!category ? <b>All</b> : "All"} (
                      {toc.reduce((n, c) => n + c.count, 0)})
                    </Link>
                  </li>
                  {toc.map((c) => {
                    const catValue =
                      c.category === "Uncategorized" ? "__none__" : c.category;
                    const tocKey =
                      c.category === "Uncategorized"
                        ? ""
                        : categoryIdentityKey(c.category);
                    const active =
                      category !== null &&
                      categoryIdentityKey(category) === tocKey;
                    return (
                      <li key={tocKey || "__none__"}>
                        <Link
                          href={`/lists/${listId}?category=${encodeURIComponent(catValue)}${modeQuery ? `&${modeQuery}` : ""}`}
                        >
                          {active ? <b>{c.category}</b> : c.category} ({c.count})
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </div>

            <div className="panel" style={{ width: "100%", marginBottom: 12 }}>
              <div className="panel-head">Filters</div>
              <div style={{ padding: 10 }}>
                <ListFilters
                  listId={listId}
                  sort={sort}
                  dir={dir}
                  q={q ?? ""}
                  minPrice={one(sp.minPrice)}
                  maxPrice={one(sp.maxPrice)}
                  category={category}
                  source={source}
                  sources={sources}
                  onlyNew={onlyNew}
                  hideBought={hideBought}
                  showHideBought={showHideBought}
                  editMode={editMode && !owner}
                />
              </div>
            </div>

            {canEdit ? (
              <div
                id="add-gift"
                className="panel"
                style={{ width: "100%", marginBottom: 12 }}
              >
                <div className="panel-head">Add a gift</div>
                <div style={{ padding: 10 }}>
                  <AddItemForm
                    csrf={csrf}
                    listId={listId}
                    members={addFormMembers}
                    categories={toc
                      .map((c) => c.category)
                      .filter((c) => c !== "Uncategorized")}
                    sources={sources}
                  />
                </div>
              </div>
            ) : null}

            <div className="panel" style={{ width: "100%", marginBottom: 12 }}>
              <div className="panel-head">Gifts</div>
              <ItemTable
                items={items}
                canEdit={canEdit}
                editMode={editMode && !owner}
                hidePurchases={hidePurchases}
                csrf={csrf}
                listId={listId}
                sort={sort}
                dir={dir}
              />
            </div>
          </div>

          {owner ? (
            <div style={{ flex: "0 1 300px", minWidth: 260 }}>
              <div className="panel" style={{ marginBottom: 12 }}>
                <div className="panel-head">Invite someone</div>
                <div style={{ padding: 10 }}>
                  <InviteForm csrf={csrf} listId={listId} />
                  {invites.length > 0 ? (
                    <ul style={{ marginTop: 10, paddingLeft: 16, fontSize: 12 }}>
                      {invites.map((i) => (
                        <li key={i.token}>
                          {i.email || "(no email)"} ·{" "}
                          <Link href={`/invite/${i.token}`}>/invite/…</Link>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              </div>

              <div className="panel" style={{ marginBottom: 12 }}>
                <div className="panel-head">Access requests</div>
                <div style={{ padding: 10 }}>
                  {pending.length === 0 ? (
                    <p style={{ margin: 0, fontSize: 13, color: "#555" }}>
                      No pending requests.
                    </p>
                  ) : (
                    <ul style={{ margin: 0, paddingLeft: 0, listStyle: "none" }}>
                      {pending.map((r) => (
                        <li key={r.id} style={{ marginBottom: 10 }}>
                          <div style={{ fontWeight: 600 }}>{r.display_name}</div>
                          <div style={{ fontSize: 12, color: "#555" }}>
                            {r.email}
                          </div>
                          <DecideRequestForm csrf={csrf} requestId={r.id} />
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              <div className="panel">
                <div className="panel-head">Who can view</div>
                <div style={{ padding: 10 }}>
                  <p style={{ margin: "0 0 8px", fontSize: 12, color: "#555" }}>
                    Shopper can shop this list. Shopper/Editor can also switch
                    to an editor view to add/edit/remove gifts. The editor view
                    never shows what was bought, so you can edit together.
                  </p>
                  {viewers.length === 0 ? (
                    <p style={{ margin: 0, fontSize: 13, color: "#555" }}>
                      Nobody yet — invite or approve a request.
                    </p>
                  ) : (
                    <table className="legacy-table" style={{ width: "100%" }}>
                      <tbody>
                        {viewers.map((v) => (
                          <tr key={v.id}>
                            <td>
                              <div>{v.display_name}</div>
                              <div style={{ fontSize: 11, color: "#666" }}>
                                {v.role === "viewer" ? "Shopper" : "Shopper/Editor"}
                              </div>
                            </td>
                            <td style={{ whiteSpace: "nowrap" }}>
                              <SetAccessRoleForm
                                csrf={csrf}
                                listId={listId}
                                userId={v.id}
                                role={normalizeListAccessRole(v.role)}
                              />
                              {" · "}
                              <RevokeAccessForm
                                csrf={csrf}
                                listId={listId}
                                userId={v.id}
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </main>
    </>
  );
}
