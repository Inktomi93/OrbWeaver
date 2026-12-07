// @subject packages/inference/src/backends/agent-sdk/session/store.ts
// A seed's deterministic session id is salted when that id already holds a different transcript. A transcript is replaced in
// place when a request shares nothing with the lineage the chat recorded, so a lineage the seed once named can come to hold
// another seed's rows; when the seed returns by a request that only shares its first row, it forks to the next salt. Past
// the ceiling the turn runs on a fresh SDK session instead of walking on. The room is the scripted child that mirrors each
// turn into the resumed transcript; the case reads the session each turn resumed from the executable's own argument vector
// and the lineage rows the writer stored.
import { expect, test } from "@orb/testkit/node";
import { readRoomCanon, sdkRoom } from "@orb/testkit/node/composed";
import { captureSdkSessionRows } from "@orb/testkit/node/rows";
import { MAX_SEED_SALT } from "#inference/backends/agent-sdk/session/store.ts";

const RESUME_FLAG = "--resume=";
/** The canon the room is born with, which every turn's seed is read from. */
const CANON_ROWS = 4;

/** Four rows' texts: `X` is the seed the case returns to, `Y` shares nothing with it, `Z` shares only its first row. */
const X = ["x1", "x2", "x3", "x4"] as const;
const Y = ["y1", "y2", "y3", "y4"] as const;
const Z = ["x1", "z2", "z3", "z4"] as const;

test("a seed whose every salted id holds another transcript forks no further and runs on a fresh session", { tags: ["slow"] }, async () => {
  await using room = await sdkRoom({ history: CANON_ROWS });
  const { h, receipts, connection } = room;

  // Put the canon back to the four rows the case states, then run one turn on them.
  const turnOn = async (texts: readonly string[]): Promise<void> => {
    const canon = await readRoomCanon(h.root, h.owner, h.chatId);
    const surplus = canon.slice(CANON_ROWS);
    if (surplus.length > 0) {
      await h.root.services.chat.deleteMessages({ principal: h.owner, chatId: h.chatId, messageIds: surplus.map((row) => row.id) });
    }
    for (const [index, row] of canon.slice(0, CANON_ROWS).entries()) {
      if (row.content !== texts[index]) {
        await h.root.services.chat.editMessage({ principal: h.owner, chatId: h.chatId, messageId: row.id, content: texts[index] ?? "" });
      }
    }
    await room.turn();
  };
  const resumedAt = (turn: number): string | undefined => receipts[turn]?.argv.find((argument) => argument.startsWith(RESUME_FLAG))?.slice(RESUME_FLAG.length);
  const storedIds = async (): Promise<string[]> => (await captureSdkSessionRows(h.root.db, h.chatId, connection.id)).map((row) => row.sdkSessionId);

  // The first turn seeds the lineage at salt zero. Each round after it replaces that lineage's rows by a request that shares
  // nothing and then by one that shares only the first row, so the seed's next return finds its id taken and forks to the next salt.
  await turnOn(X);
  const returns: (string | undefined)[] = [resumedAt(0)];
  const stored: string[][] = [await storedIds()];
  const rounds = MAX_SEED_SALT;
  for (let round = 0; round < rounds; round += 1) {
    await turnOn(Y);
    await turnOn(Z);
    await turnOn(X);
    returns.push(resumedAt(receipts.length - 1));
    stored.push(await storedIds());
  }

  // Each return below the ceiling resumed a lineage of its own, which the writer stored. The return past it resumed none and
  // stored none.
  const resumed = returns.slice(0, MAX_SEED_SALT);
  expect(new Set(resumed).size).toBe(MAX_SEED_SALT);
  expect(stored[MAX_SEED_SALT - 1]).toEqual(expect.arrayContaining(resumed));
  expect(stored.map((ids) => ids.length)).toEqual([1, 2, 3, 4, 4]);
  expect(returns[MAX_SEED_SALT]).toBeUndefined();
});
