// The stats statements spend builds read their stats-built operands inside the batch, after the reads that planned the
// batch: a library change that lands between the plan and the commit is what the batch sees. A batch that read its
// operand before it ran would commit against the library as it was.
// @subject packages/server/src/domain/spend/persistence/rollup-statements.ts
// @subject packages/server/src/domain/stats/persistence/rebuild-from-canon.ts
// @subject packages/server/src/domain/stats/persistence/character-census.ts
import { createCharacterSchema } from "@orb/contracts/character";
import type { Principal } from "@orb/contracts/identity";
import { characters } from "@orb/db";
import type { UserId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { HeldDb, ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, freshHeldDb } from "@orb/testkit/node/composed";
import { eq } from "drizzle-orm";

// A rebuild's replace batch opens with this guard: it rewrites the owner's canon version only while the snapshot holds.
const CANON_GUARD = /^insert into "stats_canon_versions".*\(SELECT COALESCE\(\(SELECT version FROM stats_canon_versions/u;
// A character delete's census move, which applies only while the character holds a seat in a started room.
const CENSUS_MOVE = /^update "owner_stats" set "characters" = /u;

async function card(root: ServerTestHarness, principal: Principal, handle: string): ReturnType<ServerTestHarness["services"]["character"]["create"]> {
  return await root.services.character.create({ principal, input: createCharacterSchema.parse({ name: handle, handle, description: `The ${handle} card` }) });
}

async function liveCount(root: ServerTestHarness, ownerId: UserId): Promise<number> {
  return (await root.services.stats.overview(ownerId))?.characters ?? 0;
}

/** Park the rebuild's guarded batch, run `between` under it, and report whether the rebuild folded again or committed. */
async function rebuildAround(held: Pick<HeldDb, "hold">, root: ServerTestHarness, ownerId: UserId, between: () => Promise<unknown>): Promise<string> {
  const gate = held.hold(CANON_GUARD);
  const rebuild = root.services.stats.reconcile(ownerId);
  await gate.reached;
  gate.disarm();
  await between();
  const again = held.hold(CANON_GUARD);
  gate.release();
  const outcome = await Promise.race([again.reached.then(() => "folded again"), rebuild.then(() => "committed")]);
  again.release();
  again.disarm();
  await rebuild;
  return outcome;
}

test("a character row that leaves while a rebuild's replace waits makes the rebuild fold again", async () => {
  using held = await freshHeldDb();
  await using root = await createServerHarness({ db: held.db });
  const owner = await root.principalFor((await root.actor()).id);
  const seated = await card(root, owner, "seated");
  const shelved = await card(root, owner, "shelved");
  const room = await root.services.chat.startChat({ principal: owner, characterIds: [seated.id], opening: "none" });
  await root.app.chatRpgOps.postNarratorMessage(room.chat.id, "The room opens.");

  // Control: with nothing landing under it, the replace commits on its first batch.
  expect(await rebuildAround(held, root, owner.userId, () => Promise.resolve())).toBe("committed");
  // Every product write of a character row also moves the canon version, so a version-only guard would catch it too. A
  // row removed outside the product moves only the owner's character count, which the guard reads inside the batch.
  expect(await rebuildAround(held, root, owner.userId, () => root.db.delete(characters).where(eq(characters.id, shelved.id)))).toBe("folded again");
});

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
