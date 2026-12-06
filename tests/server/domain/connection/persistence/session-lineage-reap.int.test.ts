// A room that keeps branching its agent-sdk session (an early line edited before each turn forks a new lineage) keeps
// only its newest lineage rows: the writer reaps the demoted rows past its bound, and the recent forks a swipe back
// re-adopts stay. Storage is the subject, so the rows are read raw.
// @subject packages/server/src/domain/connection/persistence/session-entries.ts
// @subject packages/inference/src/backends/agent-sdk/session/store.ts

import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { readRoomCanon, sdkRoom } from "@orb/testkit/node/composed";
import { captureSdkSessionRows } from "@orb/testkit/node/rows";

/** Lineages the room grows: the first seed plus one fork per edited turn, two past the writer's bound. */
const LINEAGES = 10;
const KEPT = 8;

test("a branching agent-sdk room keeps its newest lineages and reaps the demoted rows past the bound", { tags: ["slow"] }, async () => {
  await using room = await sdkRoom({ history: 4 });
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
  // Every lineage stays stored up to the bound (the positive control); past it the count holds.
  expect(stored).toEqual([2, 3, 4, 5, 6, 7, KEPT, KEPT, KEPT]);

  const kept = await rows();
  expect(kept).toHaveLength(KEPT);
  expect(kept.filter((row) => row.isPrimary).map((row) => row.sdkSessionId)).toEqual([grown.at(-1)]);
  // The oldest lineages went; the newest ones, the recent forks a swipe back re-adopts, stayed.
  expect(kept.map((row) => row.sdkSessionId)).toEqual(grown.slice(LINEAGES - KEPT));
});
