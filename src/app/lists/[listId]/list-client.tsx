"use client";

import Link from "next/link";
import {
  Fragment,
  useActionState,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  autofillItemFromUrl,
  createItem,
  deleteItem,
  markPurchased,
  unpurchase,
  updateItem,
  type ActionState,
} from "@/app/actions/items";
import type { Item } from "@/lib/types";
import { CsrfField } from "@/components/csrf-field";
import { Flash } from "@/components/flash";
import {
  categoryIdentityKey,
  normalizeCategoryLabel,
} from "@/lib/category";
import { sourceIdentityKey } from "@/lib/source";
import type { ItemView, SortDir, SortKey } from "@/lib/types";
import { NEW_GIFT_DAYS } from "@/lib/new-gift";
import { safeExternalHref, shopperProductHref } from "@/lib/url-safety";

function categorySectionLabel(raw: string | null | undefined): string {
  return normalizeCategoryLabel(raw ?? "") || "Uncategorized";
}

function canonicalSourceValue(raw: string, sources: string[]): string {
  if (!raw) return "";
  const key = sourceIdentityKey(raw);
  return sources.find((s) => sourceIdentityKey(s) === key) ?? raw;
}

const initial: ActionState = {};

function GiftThumb({ src }: { src: string }) {
  const ref = useRef<HTMLImageElement>(null);
  const [preview, setPreview] = useState<{ top: number; left: number } | null>(
    null,
  );

  function placePreview() {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const maxW = Math.min(360, window.innerWidth * 0.7);
    const maxH = Math.min(360, window.innerHeight * 0.7);
    let left = r.right + 12;
    let top = r.top;
    if (left + maxW > window.innerWidth - 8) left = r.left - maxW - 12;
    if (left < 8) left = 8;
    if (top + maxH > window.innerHeight - 8) {
      top = Math.max(8, window.innerHeight - maxH - 8);
    }
    if (top < 8) top = 8;
    setPreview({ top, left });
  }

  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        ref={ref}
        src={src}
        alt=""
        width={64}
        height={64}
        className="gift-thumb"
        tabIndex={0}
        onMouseEnter={placePreview}
        onMouseLeave={() => setPreview(null)}
        onFocus={placePreview}
        onBlur={() => setPreview(null)}
      />
      {preview ? (
        <div
          className="gift-thumb-preview"
          style={{ top: preview.top, left: preview.left }}
          aria-hidden
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt="" />
        </div>
      ) : null}
    </>
  );
}

export function ListFilters({
  
  listId,
  sort,
  dir,
  q,
  minPrice,
  maxPrice,
  category,
  source,
  sources,
  onlyNew,
  hideBought,
  showHideBought,
  editMode,
}: {
  
  listId: string;
  sort: SortKey;
  dir: SortDir;
  q: string;
  minPrice: string;
  maxPrice: string;
  category: string | null;
  source: string;
  sources: string[];
  onlyNew: boolean;
  /** Checked state. Only meaningful when showHideBought is true. */
  hideBought?: boolean;
  /** Shopper view of someone else's list. Owners and editor view omit this. */
  showHideBought?: boolean;
  editMode?: boolean;
}) {
  const selectedSource = canonicalSourceValue(source, sources);
  return (
    <form
      method="get"
      action={`/lists/${listId}`}
      className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6"
    >
      {editMode ? <input type="hidden" name="mode" value="edit" /> : null}
      {category === null ? null : category === "" ? (
        <input type="hidden" name="category" value="__none__" />
      ) : (
        <input type="hidden" name="category" value={category} />
      )}
      <div className="lg:col-span-2">
        <label className="label" htmlFor="q">
          Search
        </label>
        <input id="q" name="q" className="field" defaultValue={q} placeholder="Title, notes…" />
      </div>
      <div>
        <label className="label" htmlFor="minPrice">
          Min $
        </label>
        <input
          id="minPrice"
          name="minPrice"
          type="number"
          step="0.01"
          min="0"
          className="field"
          defaultValue={minPrice}
        />
      </div>
      <div>
        <label className="label" htmlFor="maxPrice">
          Max $
        </label>
        <input
          id="maxPrice"
          name="maxPrice"
          type="number"
          step="0.01"
          min="0"
          className="field"
          defaultValue={maxPrice}
        />
      </div>
      <div>
        <label className="label" htmlFor="source">
          Store / source
        </label>
        <select
          id="source"
          name="source"
          className="field"
          defaultValue={selectedSource}
        >
          <option value="">Any store</option>
          {sources.map((s) => (
            <option key={sourceIdentityKey(s)} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="label" htmlFor="sort">
          Sort
        </label>
        <select id="sort" name="sort" className="field" defaultValue={sort}>
          <option value="category">Category, then title</option>
          <option value="title">Title</option>
          <option value="price">Price</option>
          <option value="display_date">Show starting</option>
        </select>
      </div>
      <div>
        <label className="label" htmlFor="dir">
          Direction
        </label>
        <select id="dir" name="dir" className="field" defaultValue={dir}>
          <option value="asc">Ascending</option>
          <option value="desc">Descending</option>
        </select>
      </div>
      <div className="flex flex-wrap items-end gap-3 sm:col-span-2 lg:col-span-6">
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input
            type="checkbox"
            name="new"
            value="1"
            defaultChecked={onlyNew}
            onChange={(e) => e.currentTarget.form?.requestSubmit()}
          />
          <span>
            Show only new{" "}
            <span style={{ fontWeight: 400, color: "#555" }}>
              (added in the last {NEW_GIFT_DAYS} days)
            </span>
          </span>
        </label>
        {showHideBought ? (
          <label className="flex items-center gap-2 text-sm font-semibold">
            <input
              type="checkbox"
              name="available"
              value="1"
              defaultChecked={hideBought}
              onChange={(e) => e.currentTarget.form?.requestSubmit()}
            />
            <span>Hide gifts already bought</span>
          </label>
        ) : null}
        <button type="submit" className="btn ml-auto py-2 text-sm">
          Apply filters
        </button>
      </div>
    </form>
  );
}

function SortHeader({
  label,
  col,
  sort,
  dir,
  listId,
  editMode,
}: {
  label: string;
  col: SortKey;
  sort: SortKey;
  dir: SortDir;
  listId: string;
  editMode?: boolean;
}) {
  const nextDir = sort === col && dir === "asc" ? "desc" : "asc";
  const href = `/lists/${listId}?sort=${col}&dir=${nextDir}${editMode ? "&mode=edit" : ""}`;
  return (
    <Link href={href} style={{ color: "#fff", fontWeight: 700 }}>
      {label}
      {sort === col ? (dir === "asc" ? " ↑" : " ↓") : ""}
    </Link>
  );
}

function itemQtyLabel(item: ItemView, hidePurchases: boolean): string {
  if (item.quantity == null) return "Unlimited";
  if (hidePurchases) return String(item.quantity);
  return `${item.remaining ?? 0} left / ${item.quantity}`;
}

function ItemTitle({
  item,
  canEdit,
}: {
  item: ItemView;
  canEdit: boolean;
}) {
  // Display/outbound only — stored item.url stays as entered.
  const href = shopperProductHref(item.url);
  return (
    <>
      <p className="gift-card-title font-semibold text-ink">
        {href ? (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-pine underline-offset-2 hover:underline"
          >
            {item.title}
          </a>
        ) : (
          item.title
        )}
        {item.is_new ? <span className="new-badge">New</span> : null}
      </p>
      {item.notes ? <p className="mt-1 text-muted">{item.notes}</p> : null}
      {item.restricted ? (
        <p className="mt-1 text-xs font-semibold text-restricted">
          Restricted
          {canEdit && item.viewer_names
            ? ` · visible to ${item.viewer_names.join(", ") || "nobody yet"}`
            : ""}
        </p>
      ) : null}
    </>
  );
}

function ItemActions({
  item,
  canEdit,
  hidePurchases,
  csrf,
  listId,
}: {
  item: ItemView;
  canEdit: boolean;
  hidePurchases: boolean;
  csrf: string;
  listId: string;
}) {
  const [purchaseState, purchaseAction, purchasePending] = useActionState(
    markPurchased,
    initial,
  );
  const [unpurchaseState, unpurchaseAction, unpurchasePending] = useActionState(
    unpurchase,
    initial,
  );
  const [deleteState, deleteAction, deletePending] = useActionState(
    deleteItem,
    initial,
  );

  return (
    <div className="space-y-2">
      {canEdit ? (
        <div className="space-y-1">
          <div>
            <Link
              href={`/lists/${listId}/items/${item.id}/edit`}
              className="text-xs font-semibold text-pine underline-offset-2 hover:underline"
            >
              Edit
            </Link>
          </div>
          <form action={deleteAction}>
            <CsrfField token={csrf} />
            <input type="hidden" name="itemId" value={item.id} />
            <button
              type="submit"
              className="text-xs font-semibold text-danger hover:underline"
              disabled={deletePending}
            >
              Remove
            </button>
            <Flash error={deleteState.error} />
          </form>
        </div>
      ) : null}
      {!hidePurchases ? (
        item.is_taken && !item.i_bought ? (
          <span className="taken-text">Purchased</span>
        ) : item.i_bought ? (
          <form action={unpurchaseAction} className="space-y-1">
            <CsrfField token={csrf} />
            <input type="hidden" name="itemId" value={item.id} />
            <p className="taken-text">You marked this bought</p>
            <button
              type="submit"
              className="text-xs font-semibold text-pine underline"
              disabled={unpurchasePending}
            >
              Put it back
            </button>
            <Flash error={unpurchaseState.error} ok={unpurchaseState.ok} />
          </form>
        ) : (
          <form action={purchaseAction} className="space-y-2">
            <CsrfField token={csrf} />
            <input type="hidden" name="itemId" value={item.id} />
            {item.quantity != null && (item.remaining ?? 0) > 1 ? (
              <input
                name="quantity"
                type="number"
                min={1}
                max={item.remaining ?? 1}
                defaultValue={1}
                className="field w-20 py-1"
              />
            ) : (
              <input type="hidden" name="quantity" value="1" />
            )}
            <button
              type="submit"
              className="btn btn-amber py-1.5 text-xs"
              disabled={purchasePending}
            >
              {purchasePending ? "Checking…" : "I bought this"}
            </button>
            <Flash error={purchaseState.error} ok={purchaseState.ok} />
          </form>
        )
      ) : null}
    </div>
  );
}

export function ItemTable({
  items,
  canEdit,
  editMode,
  hidePurchases,
  csrf,
  listId,
  sort,
  dir,
}: {
  items: ItemView[];
  /** Owner or shopper/editor in edit mode — show add/edit/remove. */
  canEdit: boolean;
  /** Shopper/editor in edit mode — keep mode when sorting. */
  editMode?: boolean;
  /** Owners — never show purchase / taken UI. */
  hidePurchases: boolean;
  csrf: string;
  listId: string;
  sort: SortKey;
  dir: SortDir;
}) {
  if (items.length === 0) {
    return (
      <p className="p-6 text-muted">
        No items match these filters
        {canEdit ? (
          <>
            {" — "}
            <a href="#add-gift">add a gift</a>.
          </>
        ) : (
          "."
        )}
      </p>
    );
  }

  return (
    <>
      <div className="gift-table-desktop overflow-x-auto">
        <table className="legacy-table" style={{ minWidth: 720 }}>
          <thead>
            <tr>
              <th>
                <SortHeader
                  label="Item"
                  col="title"
                  sort={sort}
                  dir={dir}
                  listId={listId}
                  editMode={editMode}
                />
              </th>
              <th>
                <SortHeader
                  label="Price"
                  col="price"
                  sort={sort}
                  dir={dir}
                  listId={listId}
                  editMode={editMode}
                />
              </th>
              <th>Store</th>
              <th>Qty</th>
              <th>
                <SortHeader
                  label="Show starting"
                  col="display_date"
                  sort={sort}
                  dir={dir}
                  listId={listId}
                  editMode={editMode}
                />
              </th>
              <th>Added</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item, index) => {
              const catLabel = categorySectionLabel(item.category);
              const prevKey =
                index === 0
                  ? null
                  : categoryIdentityKey(items[index - 1].category ?? "");
              const showCategoryBreak =
                index === 0 || categoryIdentityKey(item.category ?? "") !== prevKey;
              return (
                <Fragment key={item.id}>
                  {showCategoryBreak ? (
                    <tr className="category-section">
                      <td colSpan={7}>{catLabel}</td>
                    </tr>
                  ) : null}
                  <ItemRow
                    item={item}
                    canEdit={canEdit}
                    hidePurchases={hidePurchases}
                    csrf={csrf}
                    listId={listId}
                  />
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="gift-list-mobile">
        <div className="gift-sort-bar" aria-label="Sort gifts">
          <SortHeader
            label="Item"
            col="title"
            sort={sort}
            dir={dir}
            listId={listId}
            editMode={editMode}
          />
          <SortHeader
            label="Price"
            col="price"
            sort={sort}
            dir={dir}
            listId={listId}
            editMode={editMode}
          />
          <SortHeader
            label="Show starting"
            col="display_date"
            sort={sort}
            dir={dir}
            listId={listId}
            editMode={editMode}
          />
        </div>
        {items.map((item, index) => {
          const catLabel = categorySectionLabel(item.category);
          const prevKey =
            index === 0
              ? null
              : categoryIdentityKey(items[index - 1].category ?? "");
          const showCategoryBreak =
            index === 0 || categoryIdentityKey(item.category ?? "") !== prevKey;
          const qtyLabel = itemQtyLabel(item, hidePurchases);
          const thumb = safeExternalHref(item.image_url);
          return (
            <Fragment key={`m-${item.id}`}>
              {showCategoryBreak ? (
                <div className="gift-card-category">{catLabel}</div>
              ) : null}
              <article
                className={[
                  "gift-card",
                  item.restricted ? "restricted-cue" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
              >
                <div className="gift-card-top">
                  {thumb ? <GiftThumb src={thumb} /> : null}
                  <div className="gift-card-body">
                    <ItemTitle item={item} canEdit={canEdit} />
                    <div className="gift-card-meta">
                      <span>
                        <strong>Price</strong>{" "}
                        {item.price != null
                          ? `$${Number(item.price).toFixed(2)}`
                          : "—"}
                      </span>
                      <span>
                        <strong>Store</strong> {item.source || "—"}
                      </span>
                      <span>
                        <strong>Qty</strong> {qtyLabel}
                      </span>
                      <span>
                        <strong>Show</strong> {item.display_date ?? "—"}
                      </span>
                      <span>
                        <strong>Added</strong> {item.added_date || "—"}
                      </span>
                    </div>
                  </div>
                </div>
                <div className="gift-card-actions">
                  <ItemActions
                    item={item}
                    canEdit={canEdit}
                    hidePurchases={hidePurchases}
                    csrf={csrf}
                    listId={listId}
                  />
                </div>
              </article>
            </Fragment>
          );
        })}
      </div>
    </>
  );
}

function ItemRow({
  item,
  canEdit,
  hidePurchases,
  csrf,
  listId,
}: {
  item: ItemView;
  canEdit: boolean;
  hidePurchases: boolean;
  csrf: string;
  listId: string;
}) {
  const qtyLabel = itemQtyLabel(item, hidePurchases);
  const thumb = safeExternalHref(item.image_url);

  return (
    <tr
      className={[
        "row-hover border-b border-[rgba(20,53,44,0.08)] align-top",
        item.restricted ? "restricted-cue" : "",
        !hidePurchases && item.is_taken ? "taken-row" : "",
      ].join(" ")}
    >
      <td className="px-4 py-3">
        <div className="flex gap-3">
          {thumb ? <GiftThumb src={thumb} /> : null}
          <div>
            <ItemTitle item={item} canEdit={canEdit} />
          </div>
        </div>
      </td>
      <td className="px-4 py-3 text-right tabular-nums">
        {item.price != null ? `$${Number(item.price).toFixed(2)}` : "—"}
      </td>
      <td className="px-4 py-3 text-muted">{item.source || "—"}</td>
      <td className="px-4 py-3">{qtyLabel}</td>
      <td className="px-4 py-3 text-muted">{item.display_date ?? "—"}</td>
      <td className="px-4 py-3 text-muted tabular-nums">
        {item.added_date || "—"}
      </td>
      <td className="px-4 py-3">
        <ItemActions
          item={item}
          canEdit={canEdit}
          hidePurchases={hidePurchases}
          csrf={csrf}
          listId={listId}
        />
      </td>
    </tr>
  );
}

export function AddItemForm({
  csrf,
  listId,
  members,
  categories = [],
  sources = [],
}: {
  csrf: string;
  listId: string;
  members: { id: string; display_name: string }[];
  /** Existing list categories for suggestions (already deduped). */
  categories?: string[];
  /** Existing list store/source labels for suggestions (already deduped). */
  sources?: string[];
}) {
  const [state, action, pending] = useActionState(createItem, initial);
  const [qtyMode, setQtyMode] = useState("1");
  const [quantity, setQuantity] = useState("2");
  const [restricted, setRestricted] = useState(false);
  const [viewerIds, setViewerIds] = useState<string[]>([]);
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("");
  const [price, setPrice] = useState("");
  const [displayDate, setDisplayDate] = useState("");
  const [source, setSource] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [notes, setNotes] = useState("");
  const [autofillMsg, setAutofillMsg] = useState<string | undefined>();
  const [autofillPending, setAutofillPending] = useState(false);
  const wasPending = useRef(false);

  function clearForm() {
    setUrl("");
    setTitle("");
    setCategory("");
    setPrice("");
    setQtyMode("1");
    setQuantity("2");
    setDisplayDate("");
    setSource("");
    setImageUrl("");
    setNotes("");
    setRestricted(false);
    setViewerIds([]);
    setAutofillMsg(undefined);
  }

  // After a successful add, keep the form open but clear fields for the next gift.
  useEffect(() => {
    if (wasPending.current && !pending && state.ok) {
      clearForm();
    }
    wasPending.current = pending;
  }, [pending, state.ok]);

  async function onAutofill() {
    setAutofillPending(true);
    setAutofillMsg(undefined);
    try {
      const result = await autofillItemFromUrl(url, csrf);
      if (result.title) setTitle(result.title);
      if (result.price) setPrice(result.price);
      if (result.source) setSource(result.source);
      if (result.imageUrl) setImageUrl(result.imageUrl);
      // Notes are never filled from Auto-fill.
      setAutofillMsg(
        result.warning ||
          (result.title || result.price
            ? "Filled from link — edit anything that looks off."
            : "No fields found — edit manually."),
      );
    } finally {
      setAutofillPending(false);
    }
  }

  return (
    <form action={action} className="mt-4 grid gap-4 sm:grid-cols-2">
      <CsrfField token={csrf} />
      <input type="hidden" name="listId" value={listId} />
      <div className="sm:col-span-2">
        <Flash error={state.error} ok={state.ok} />
        {autofillMsg ? (
          <p style={{ fontSize: 12, color: "#333", marginTop: 0 }}>{autofillMsg}</p>
        ) : null}
      </div>
      <div className="sm:col-span-2">
        <label className="label" htmlFor="url">
          Gift URL
        </label>
        <div className="autofill-row">
          <input
            id="url"
            name="url"
            type="url"
            className="field"
            placeholder="https://"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <button
            type="button"
            className="btn"
            disabled={autofillPending || !url.trim()}
            onClick={() => void onAutofill()}
          >
            {autofillPending ? "Fetching…" : "Auto-fill"}
          </button>
        </div>
        <span style={{ display: "block", marginTop: 4, fontSize: 11, color: "#555" }}>
          Paste a product link, then Auto-fill. You can edit every field afterward.
        </span>
      </div>
      <div className="sm:col-span-2">
        <label className="label" htmlFor="title">
          Title
        </label>
        <input
          id="title"
          name="title"
          className="field"
          required
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </div>
      <div>
        <label className="label" htmlFor="category">
          Category
        </label>
        <input
          id="category"
          name="category"
          className="field"
          list="gift-category-suggestions"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          autoComplete="off"
        />
        {categories.length > 0 ? (
          <datalist id="gift-category-suggestions">
            {categories.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        ) : null}
      </div>
      <div>
        <label className="label" htmlFor="price">
          Price
        </label>
        <input
          id="price"
          name="price"
          type="number"
          min="0"
          step="0.01"
          className="field"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
        />
      </div>
      <div>
        <label className="label" htmlFor="qtyMode">
          Quantity
        </label>
        <select
          id="qtyMode"
          name="qtyMode"
          className="field"
          value={qtyMode}
          onChange={(e) => setQtyMode(e.target.value)}
        >
          <option value="1">One</option>
          <option value="n">Multiple</option>
          <option value="unlimited">Unlimited (e.g. gift card)</option>
        </select>
      </div>
      {qtyMode === "n" ? (
        <div>
          <label className="label" htmlFor="quantity">
            How many
          </label>
          <input
            id="quantity"
            name="quantity"
            type="number"
            min={1}
            className="field"
            required
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
          />
        </div>
      ) : (
        <div />
      )}
      <div>
        <label className="label" htmlFor="displayDate">
          Show to others starting
        </label>
        <input
          id="displayDate"
          name="displayDate"
          type="date"
          className="field"
          value={displayDate}
          onChange={(e) => setDisplayDate(e.target.value)}
        />
        <span style={{ display: "block", marginTop: 4, fontSize: 11, color: "#555" }}>
          Leave blank to show immediately. Until this date, only you see the gift.
        </span>
      </div>
      <div>
        <label className="label" htmlFor="source">
          Store / source
        </label>
        <input
          id="source"
          name="source"
          className="field"
          list="gift-source-suggestions"
          placeholder="Amazon (from URL if blank)"
          value={source}
          onChange={(e) => setSource(e.target.value)}
          autoComplete="off"
        />
        {sources.length > 0 ? (
          <datalist id="gift-source-suggestions">
            {sources.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        ) : null}
      </div>
      <div className="sm:col-span-2">
        <label className="label" htmlFor="imageUrl">
          Image URL (shown at 64×64)
        </label>
        <input
          id="imageUrl"
          name="imageUrl"
          type="url"
          className="field"
          value={imageUrl}
          onChange={(e) => setImageUrl(e.target.value)}
        />
      </div>
      <div className="sm:col-span-2">
        <label className="label" htmlFor="notes">
          Notes
        </label>
        <textarea
          id="notes"
          name="notes"
          className="field min-h-24"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>
      <div className="sm:col-span-2">
        <label className="flex items-center gap-2 text-sm font-semibold text-muted">
          <input
            type="checkbox"
            name="restricted"
            checked={restricted}
            onChange={(e) => setRestricted(e.target.checked)}
          />
          Restricted visibility (selected people only)
        </label>
        {restricted && (
          <div className="mt-2 max-h-40 space-y-1 overflow-auto rounded-lg border border-[rgba(20,53,44,0.1)] bg-white/60 p-2">
            {members.length === 0 ? (
              <p className="text-sm text-muted">
                No one with access yet — invite someone first.
              </p>
            ) : (
              members.map((m) => (
                <label key={m.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    name="viewerIds"
                    value={m.id}
                    checked={viewerIds.includes(m.id)}
                    onChange={(e) => {
                      setViewerIds((prev) =>
                        e.target.checked
                          ? [...prev, m.id]
                          : prev.filter((id) => id !== m.id),
                      );
                    }}
                  />
                  {m.display_name}
                </label>
              ))
            )}
          </div>
        )}
      </div>
      <div className="sm:col-span-2">
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? "Adding…" : "Add item"}
        </button>
      </div>
    </form>
  );
}

function dateInputValue(raw: string | null | undefined): string {
  if (!raw) return "";
  // Accept ISO timestamps or plain YYYY-MM-DD
  const m = String(raw).match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : "";
}

export function EditItemForm({
  csrf,
  listId,
  item,
  members,
  initialViewerIds,
  categories = [],
  sources = [],
}: {
  csrf: string;
  listId: string;
  item: Item;
  members: { id: string; display_name: string }[];
  initialViewerIds: string[];
  /** Existing list categories for suggestions (already deduped). */
  categories?: string[];
  /** Existing list store/source labels for suggestions (already deduped). */
  sources?: string[];
}) {
  const [state, action, pending] = useActionState(updateItem, initial);
  const initialQtyMode =
    item.quantity == null ? "unlimited" : item.quantity === 1 ? "1" : "n";
  const [qtyMode, setQtyMode] = useState(initialQtyMode);
  const [quantity, setQuantity] = useState(
    item.quantity != null && item.quantity > 1 ? String(item.quantity) : "2",
  );
  const [restricted, setRestricted] = useState(item.restricted);
  const [viewerIds, setViewerIds] = useState<string[]>(initialViewerIds);
  const [url, setUrl] = useState(item.url || "");
  const [title, setTitle] = useState(item.title);
  const [category, setCategory] = useState(item.category || "");
  const [price, setPrice] = useState(
    item.price != null && item.price !== "" ? String(Number(item.price)) : "",
  );
  const [displayDate, setDisplayDate] = useState(dateInputValue(item.display_date));
  const [source, setSource] = useState(item.source || "");
  const [imageUrl, setImageUrl] = useState(item.image_url || "");
  const [notes, setNotes] = useState(item.notes || "");
  const [autofillMsg, setAutofillMsg] = useState<string | undefined>();
  const [autofillPending, setAutofillPending] = useState(false);

  async function onAutofill() {
    setAutofillPending(true);
    setAutofillMsg(undefined);
    try {
      const result = await autofillItemFromUrl(url, csrf);
      if (result.title) setTitle(result.title);
      if (result.price) setPrice(result.price);
      if (result.source) setSource(result.source);
      if (result.imageUrl) setImageUrl(result.imageUrl);
      setAutofillMsg(
        result.warning ||
          (result.title || result.price
            ? "Filled from link — edit anything that looks off."
            : "No fields found — edit manually."),
      );
    } finally {
      setAutofillPending(false);
    }
  }

  return (
    <form action={action} className="mt-4 grid gap-4 sm:grid-cols-2">
      <CsrfField token={csrf} />
      <input type="hidden" name="itemId" value={item.id} />
      <input type="hidden" name="listId" value={listId} />
      <div className="sm:col-span-2">
        <Flash error={state.error} ok={state.ok} />
        {autofillMsg ? (
          <p style={{ fontSize: 12, color: "#333", marginTop: 0 }}>{autofillMsg}</p>
        ) : null}
      </div>
      <div className="sm:col-span-2">
        <label className="label" htmlFor="url">
          Gift URL
        </label>
        <div className="autofill-row">
          <input
            id="url"
            name="url"
            type="url"
            className="field"
            placeholder="https://"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <button
            type="button"
            className="btn"
            disabled={autofillPending || !url.trim()}
            onClick={() => void onAutofill()}
          >
            {autofillPending ? "Fetching…" : "Auto-fill"}
          </button>
        </div>
      </div>
      <div className="sm:col-span-2">
        <label className="label" htmlFor="title">
          Title
        </label>
        <input
          id="title"
          name="title"
          className="field"
          required
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </div>
      <div>
        <label className="label" htmlFor="category">
          Category
        </label>
        <input
          id="category"
          name="category"
          className="field"
          list="gift-category-suggestions-edit"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          autoComplete="off"
        />
        {categories.length > 0 ? (
          <datalist id="gift-category-suggestions-edit">
            {categories.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        ) : null}
      </div>
      <div>
        <label className="label" htmlFor="price">
          Price
        </label>
        <input
          id="price"
          name="price"
          type="number"
          min="0"
          step="0.01"
          className="field"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
        />
      </div>
      <div>
        <label className="label" htmlFor="qtyMode">
          Quantity
        </label>
        <select
          id="qtyMode"
          name="qtyMode"
          className="field"
          value={qtyMode}
          onChange={(e) => setQtyMode(e.target.value)}
        >
          <option value="1">One</option>
          <option value="n">Multiple</option>
          <option value="unlimited">Unlimited (e.g. gift card)</option>
        </select>
      </div>
      {qtyMode === "n" ? (
        <div>
          <label className="label" htmlFor="quantity">
            How many
          </label>
          <input
            id="quantity"
            name="quantity"
            type="number"
            min={1}
            className="field"
            required
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
          />
        </div>
      ) : (
        <div />
      )}
      <div>
        <label className="label" htmlFor="displayDate">
          Show to others starting
        </label>
        <input
          id="displayDate"
          name="displayDate"
          type="date"
          className="field"
          value={displayDate}
          onChange={(e) => setDisplayDate(e.target.value)}
        />
      </div>
      <div>
        <label className="label" htmlFor="source">
          Store / source
        </label>
        <input
          id="source"
          name="source"
          className="field"
          list="gift-source-suggestions-edit"
          placeholder="Amazon (from URL if blank)"
          value={source}
          onChange={(e) => setSource(e.target.value)}
          autoComplete="off"
        />
        {sources.length > 0 ? (
          <datalist id="gift-source-suggestions-edit">
            {sources.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        ) : null}
      </div>
      <div className="sm:col-span-2">
        <label className="label" htmlFor="imageUrl">
          Image URL (shown at 64×64)
        </label>
        <input
          id="imageUrl"
          name="imageUrl"
          type="url"
          className="field"
          value={imageUrl}
          onChange={(e) => setImageUrl(e.target.value)}
        />
      </div>
      <div className="sm:col-span-2">
        <label className="label" htmlFor="notes">
          Notes
        </label>
        <textarea
          id="notes"
          name="notes"
          className="field min-h-24"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>
      <div className="sm:col-span-2">
        <label className="flex items-center gap-2 text-sm font-semibold text-muted">
          <input
            type="checkbox"
            name="restricted"
            checked={restricted}
            onChange={(e) => setRestricted(e.target.checked)}
          />
          Restricted visibility (selected people only)
        </label>
        {restricted && (
          <div className="mt-2 max-h-40 space-y-1 overflow-auto rounded-lg border border-[rgba(20,53,44,0.1)] bg-white/60 p-2">
            {members.length === 0 ? (
              <p className="text-sm text-muted">
                No one with access yet — invite someone first.
              </p>
            ) : (
              members.map((m) => (
                <label key={m.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    name="viewerIds"
                    value={m.id}
                    checked={viewerIds.includes(m.id)}
                    onChange={(e) => {
                      setViewerIds((prev) =>
                        e.target.checked
                          ? [...prev, m.id]
                          : prev.filter((id) => id !== m.id),
                      );
                    }}
                  />
                  {m.display_name}
                </label>
              ))
            )}
          </div>
        )}
      </div>
      <div className="sm:col-span-2" style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? "Saving…" : "Save changes"}
        </button>
        <Link href={`/lists/${listId}?mode=edit`} className="btn" style={{ textDecoration: "none" }}>
          Cancel
        </Link>
      </div>
    </form>
  );
}
