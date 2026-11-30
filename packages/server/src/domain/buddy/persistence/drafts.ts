// domain/buddy/persistence/drafts — the buddy's chat-area drafts (D364), one immutable row per draft in the buddy
// database. Every statement names the caller's own user id, so no draft of another user is read or deleted. A stored
// value is the kind's parsed item; readers parse it again, so a row this build cannot read is reported, never applied.

import type { BuddyProposalKind } from "@orb/contracts/buddy";
import type { BuddyDb } from "@orb/db";
import { buddyDrafts } from "@orb/db/buddy-schema";
import type { BuddyDraftId, UserId } from "@orb/kit/ids";
import type { JsonValue, UnreadableJsonText } from "@orb/kit/json";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { WorkspaceOwner } from "./workspace.ts";

/** A stored draft as read: its kind and its value, which the caller parses with the kind's schema. */
export interface StoredBuddyDraft {
  readonly id: BuddyDraftId;
  readonly kind: BuddyProposalKind;
  readonly value: JsonValue | UnreadableJsonText;
  readonly createdAt: number;
}

export async function insertDraft(
  db: BuddyDb,
  owner: WorkspaceOwner,
  draft: { readonly id: BuddyDraftId; readonly kind: BuddyProposalKind; readonly value: JsonValue; readonly at: number },
): Promise<void> {
  await db.insert(buddyDrafts).values({ id: draft.id, ...owner, kind: draft.kind, value: draft.value, createdAt: draft.at });
}

/** The owner's drafts, oldest first; `ids` narrows to those ids. */
export async function selectDrafts(db: BuddyDb, ownerUserId: UserId, ids?: readonly BuddyDraftId[]): Promise<readonly StoredBuddyDraft[]> {
  return await db
    .select({ id: buddyDrafts.id, kind: buddyDrafts.kind, value: buddyDrafts.value, createdAt: buddyDrafts.createdAt })
    .from(buddyDrafts)
    .where(and(eq(buddyDrafts.ownerUserId, ownerUserId), ids === undefined ? undefined : inArray(buddyDrafts.id, ids)))
    .orderBy(asc(buddyDrafts.createdAt), asc(buddyDrafts.id));
}

export async function deleteDrafts(db: BuddyDb, ownerUserId: UserId, ids: readonly BuddyDraftId[]): Promise<void> {
  if (ids.length > 0) {
    await db.delete(buddyDrafts).where(and(eq(buddyDrafts.ownerUserId, ownerUserId), inArray(buddyDrafts.id, ids)));
  }
}
