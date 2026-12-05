import { notFound, redirect } from "next/navigation";
import { requireAppUser } from "@/lib/session";
import { canEditListItems, isListOwner } from "@/lib/authz";
import { sql } from "@/lib/db";

type Props = { params: Promise<{ listId: string }> };

/** Legacy / deep link — add form lives above the gift list now. */
export default async function AddGiftPage({ params }: Props) {
  const { listId } = await params;
  const user = await requireAppUser();
  if (!(await canEditListItems(listId, user.id))) notFound();

  const lists = await sql<{ id: string }>(
    "select id from wish_lists where id = $1",
    [listId],
  );
  if (!lists.length) notFound();

  const owner = await isListOwner(listId, user.id);
  const mode = owner ? "" : "?mode=edit";
  redirect(`/lists/${listId}${mode}#add-gift`);
}
