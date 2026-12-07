// A room that keeps branching its agent-sdk session (an early line edited before each turn forks a new lineage) keeps
// only its newest lineage rows: the writer reaps the demoted rows past its bound, the runtime drops the reaped lineages'
// frames with their rows, and the recent forks a swipe back re-adopts stay. The primary seat is never reaped, even on a
// pair that holds more rows than the bound. Storage is the subject, so the rows are read raw.
// @subject packages/server/src/domain/connection/persistence/session-entries.ts
// @subject packages/inference/src/backends/agent-sdk/session/store.ts

import { sessionEntries } from "@orb/db";
import { databaseHandle } from "@orb/db/wiring-driver";
import { brandedId, ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { readRoomCanon, sdkRoom } from "@orb/testkit/node/composed";
import { captureSdkSessionRows } from "@orb/testkit/node/rows";
import { createSessionEntryWriter } from "#server/domain/connection/index.ts";

const sdkSessionIdOf = brandedId("AgentSdkSessionId");

/** Lineages the room grows: the first seed plus one fork per edited turn, well past the writer's bound, which the case reads
 *  off the stored count instead of copying it. */
const LINEAGES = 12;
/** A pair's row count that no plausible bound reaches. */
const ROWS_PAST_ANY_BOUND = 12;
/** Canon lines the room is born with. */
const HISTORY = 4;

test("a branching agent-sdk room keeps its newest lineages, reaps the demoted rows past the bound and drops their frames", { tags: ["slow"] }, async () => {
  await using room = await sdkRoom({ history: HISTORY });
  const { h } = room;
  const edited = present((await readRoomCanon(h.root, h.owner, h.chatId))[1]);
  const rows = (): ReturnType<typeof captureSdkSessionRows> => captureSdkSessionRows(h.root.db, h.chatId, room.connection.id);

  await room.turn();
  const grown: string[] = [];
  const stored: number[] = [];
  for (let branch = 1; branch < LINEAGES; branch += 1) {
    await h.root.services.chat.editMessage({ principal: h.owner, chatId: h.chatId, messageId: edited.id, content: `The branch numbered ${String(branch)}.` });
    await room.turn();
    const now = await rows();
    grown.push(...now.map((row) => row.sdkSessionId).filter((id) => !grown.includes(id)));
    stored.push(now.length);
  }
  expect(grown).toHaveLength(LINEAGES);
  // The stored count climbs one lineage at a time (the positive control), then holds at the writer's bound.
  const bound = Math.max(...stored);
  expect(stored).toEqual(Array.from({ length: LINEAGES - 1 }, (_, index) => Math.min(index + 2, bound)));
  expect(stored.filter((count) => count === bound).length).toBeGreaterThan(1);

  const kept = await rows();
  expect(kept).toHaveLength(bound);
  expect(kept.filter((row) => row.isPrimary).map((row) => row.sdkSessionId)).toEqual([grown.at(-1)]);
  // The oldest lineages went; the newest ones, the recent forks a swipe back re-adopts, stayed.
  expect(kept.map((row) => row.sdkSessionId)).toEqual(grown.slice(LINEAGES - bound));

  // The reaped lineage lost its frames with its row, so returning the room to the canon it was first seeded from seeds it
  // afresh and its row comes back as the primary. Frames the runtime kept would resume a lineage the writer has no row to
  // promote, leaving the room without a row for it.
  const grownCanon = await readRoomCanon(h.root, h.owner, h.chatId);
  await h.root.services.chat.deleteMessages({ principal: h.owner, chatId: h.chatId, messageIds: grownCanon.slice(HISTORY).map((message) => message.id) });
  await h.root.services.chat.editMessage({ principal: h.owner, chatId: h.chatId, messageId: edited.id, content: edited.content });
  await room.turn();
  const back = await rows();
  expect(back.filter((row) => row.isPrimary).map((row) => row.sdkSessionId)).toEqual([grown[0]]);
  expect(back).toHaveLength(bound);
});

test("a pair holding more lineages than the bound never reaps its primary seat, however old its row is", async () => {
  await using room = await sdkRoom({ history: 2 });
  const { h } = room;
  const ids = createSeededIds();
  const sessionIds = Array.from({ length: ROWS_PAST_ANY_BOUND }, () => sdkSessionIdOf.parse(ids.uuid()));
  // A database that grew before the writer reaped holds more rows than the bound, the live seat on its oldest.
  await h.root.db.insert(sessionEntries).values(
    sessionIds.map((sdkSessionId, seq) => ({
      id: ids.typeId(ID_PREFIX.sessionEntry),
      chatId: h.chatId,
      connectionId: room.connection.id,
      sdkSessionId,
      seq,
      isPrimary: seq === 0,
    })),
  );
  const writer = createSessionEntryWriter(databaseHandle(h.root.db), () => ids.typeId(ID_PREFIX.sessionEntry));

  // The runtime re-seeds the live lineage after a restart: the insert lands on its own row and reaps the demoted rows past the
  // writer's bound, never the seat it just set, though that row is older than every one it reaps.
  const [live, ...demoted] = sessionIds;
  const reaped = await writer.insert({ chatId: h.chatId, connectionId: room.connection.id, sdkSessionId: present(live) });
  expect(reaped.length).toBeGreaterThan(0);
  expect(reaped).not.toContain(live);
  const left = await captureSdkSessionRows(h.root.db, h.chatId, room.connection.id);
  expect(left.length).toBeLessThan(ROWS_PAST_ANY_BOUND);
  expect(left.filter((row) => row.isPrimary).map((row) => row.sdkSessionId)).toEqual([live]);
  expect(left.map((row) => row.sdkSessionId)).toEqual([live, ...demoted.filter((id) => !reaped.includes(id))]);
});
