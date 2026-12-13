// The avatar backfill counts the staged cards it would not link because their bytes no longer match the hash the import
// recorded, in the forecast and in the real run, so the workload row can tell a clean pass from one that left cards behind.
// @subject packages/server/src/domain/gallery/verbs/backfill-avatars.ts
import { createHash } from "node:crypto";
import { createCharacterSchema } from "@orb/contracts/character";
import { expect, test } from "@orb/testkit/node";
import { magicBytes } from "@orb/testkit/node/helpers";

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

test("a staged card whose bytes do not match its recorded hash is counted as mismatched and never linked, in the dry run and the real run", async ({
  harness,
  services,
}) => {
  const owner = await harness.principalFor(harness.ownerId);
  const [intact, altered] = await Promise.all(
    ["backfill-intact", "backfill-altered"].map((handle) =>
      services.character.create({ principal: owner, input: createCharacterSchema.parse({ handle, name: handle, description: `${handle} keeps watch.` }) }),
    ),
  );
  if (intact === undefined || altered === undefined) {
    throw new Error("the production character verb returned no card");
  }
  const bytes = magicBytes("png");
  const changed = Uint8Array.from([...bytes, 7]);
  const cards = [
    { characterId: intact.id, bytes, importHash: sha256(bytes) },
    { characterId: altered.id, bytes: changed, importHash: sha256(bytes) },
  ];
  const signal = new AbortController().signal;

  expect(await services.gallery.backfillAvatars({ ownerId: harness.ownerId, cards, dryRun: true, signal })).toEqual({ scanned: 2, linked: 1, mismatched: 1 });
  expect(await services.gallery.backfillAvatars({ ownerId: harness.ownerId, cards, signal })).toEqual({ scanned: 2, linked: 1, mismatched: 1 });
  // Control: a pass over only the intact card has nothing mismatched.
  expect(await services.gallery.backfillAvatars({ ownerId: harness.ownerId, cards: cards.slice(0, 1), signal })).toEqual({
    scanned: 1,
    linked: 1,
    mismatched: 0,
  });
});
