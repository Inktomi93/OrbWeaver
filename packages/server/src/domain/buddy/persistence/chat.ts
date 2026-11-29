// domain/buddy/persistence/chat — the chat area's record: the user's talk with the buddy outside any workspace, one row
// per entry in `seq` order per owner. Entries share the session record's body shape (a chat area writes no compaction
// and no workspace fields). Append-only; the buddy delete's purge removes it.

import type { BuddyDb } from "@orb/db";
import { buddyChatEntries } from "@orb/db/buddy-schema";
import type { UserId } from "@orb/kit/ids";
import { jsonValueSchema } from "@orb/kit/json";
import { asc, desc, eq } from "drizzle-orm";
import type { BuddyLoopEntry, BuddyLoopEntryWrite } from "../contract/loop.ts";
import { loopEntryBody, parseLoopEntryBody } from "./loop.ts";
import type { WorkspaceOwner } from "./workspace.ts";

/** The owner's whole chat record, in order. */
export async function selectChatEntries(db: BuddyDb, ownerUserId: UserId): Promise<readonly BuddyLoopEntry[]> {
  const rows = await db
    .select({ seq: buddyChatEntries.seq, body: buddyChatEntries.body })
    .from(buddyChatEntries)
    .where(eq(buddyChatEntries.ownerUserId, ownerUserId))
    .orderBy(asc(buddyChatEntries.seq));
  return rows.map((row): BuddyLoopEntry => ({ ...parseLoopEntryBody(row.body), seq: row.seq }));
}

/** Append `entries` after the owner's last chat entry. A chat turn runs inside one request and the client sends one at
 *  a time; a second concurrent turn's insert collides on the primary key and fails rather than interleave. */
export async function appendChatEntries(db: BuddyDb, owner: WorkspaceOwner, entries: readonly BuddyLoopEntryWrite[], at: number): Promise<void> {
  if (entries.length === 0) {
    return;
  }
  const last = await db
    .select({ seq: buddyChatEntries.seq })
    .from(buddyChatEntries)
    .where(eq(buddyChatEntries.ownerUserId, owner.ownerUserId))
    .orderBy(desc(buddyChatEntries.seq))
    .limit(1);
  const first = (last.at(0)?.seq ?? 0) + 1;
  await db
    .insert(buddyChatEntries)
    .values(entries.map((entry, index) => ({ ...owner, seq: first + index, body: jsonValueSchema.parse(loopEntryBody(entry)), createdAt: at })));
}
