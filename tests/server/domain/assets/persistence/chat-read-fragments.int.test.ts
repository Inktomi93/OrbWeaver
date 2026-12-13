// The asset predicate the assets domain builds for chat's background writes scopes as the subquery it replaced: an
// existing asset matches, an id no asset row holds does not, and with an owner named only that owner's asset matches.
// @subject packages/server/src/domain/assets/persistence/chat-reads.ts
import { databaseHandle } from "@orb/db/wiring-driver";
import type { AssetId, UserId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { createAssetExistsSql } from "@orb/server/domain/assets";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { makeAssetBytes } from "@orb/testkit/node/composed";
import { sql } from "drizzle-orm";

const PNG = "image/png";

async function holds(harness: ServerTestHarness, assetId: AssetId, ownerId?: UserId): Promise<boolean> {
  const exists = createAssetExistsSql(databaseHandle(harness.db));
  const row = await harness.db.get<{ hit: number }>(sql`SELECT ${exists(assetId, ownerId)} AS hit`);
  return row.hit === 1;
}

test("the asset fragment matches an existing asset, only its owner's when one is named, and never a missing one", async ({ harness }) => {
  const owner = await harness.principalFor(harness.ownerId);
  const stranger = await harness.principalFor((await harness.actor()).id);
  const stored = await harness.services.assets.store({
    automationDepth: 0,
    principal: owner,
    bytes: makeAssetBytes(harness.idSource.typeId(ID_PREFIX.asset)),
    kind: "attachment",
    mime: PNG,
  });

  expect(await holds(harness, stored.assetId)).toBe(true);
  expect(await holds(harness, stored.assetId, harness.ownerId)).toBe(true);
  expect(await holds(harness, stored.assetId, stranger.userId)).toBe(false);
  expect(await holds(harness, harness.idSource.typeId(ID_PREFIX.asset))).toBe(false);
});
