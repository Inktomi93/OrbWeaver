// The census statement spend builds reads its stats-built seat operand inside the batch, after the reads that planned
// the batch: a room that starts between the plan and the commit is what the statement sees. A statement that read its
// operand before the batch ran would count against the library as it was.
// @subject packages/server/src/domain/spend/persistence/rollup-statements.ts
// @subject packages/server/src/domain/stats/persistence/character-census.ts
import { createCharacterSchema } from "@orb/contracts/character";
import type { Principal } from "@orb/contracts/identity";
import type { UserId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, freshHeldDb } from "@orb/testkit/node/composed";

// A character delete's census move, which applies only while the character holds a seat in a started room.
const CENSUS_MOVE = /^update "owner_stats" set "characters" = /u;

async function card(root: ServerTestHarness, principal: Principal, handle: string): ReturnType<ServerTestHarness["services"]["character"]["create"]> {
  return await root.services.character.create({ principal, input: createCharacterSchema.parse({ name: handle, handle, description: `The ${handle} card` }) });
}

async function liveCount(root: ServerTestHarness, ownerId: UserId): Promise<number> {
  return (await root.services.stats.overview(ownerId))?.characters ?? 0;
}

test("a room that starts while a character delete waits is counted out of the character count by that delete", async () => {
  using held = await freshHeldDb();
  await using root = await createServerHarness({ db: held.db });
  const owner = await root.principalFor((await root.actor()).id);
  const pending = await card(root, owner, "pending");
  const room = await root.services.chat.startChat({ principal: owner, characterIds: [pending.id], opening: "none" });
  expect(await liveCount(root, owner.userId)).toBe(0);

  // The delete plans against a library where the card holds no seat in a started room, then the room starts under it.
  const gate = held.hold(CENSUS_MOVE);
  const removal = root.services.character.remove({ principal: owner, characterId: pending.id });
  await gate.reached;
  gate.disarm();
  await root.app.chatRpgOps.postNarratorMessage(room.chat.id, "The room opens.");
  // Control: the start counted the card while the delete waited.
  expect(await liveCount(root, owner.userId)).toBe(1);
  gate.release();
  await removal;

  expect(await liveCount(root, owner.userId)).toBe(0);
});
