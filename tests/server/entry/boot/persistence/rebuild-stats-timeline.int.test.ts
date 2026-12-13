// @subject packages/server/src/entry/boot/rebuild-stats-timeline.ts
// @subject packages/server/src/domain/stats/persistence/rebuild-from-canon.ts
// Boot rebuilds the stats timeline of every owner whose rollups record activity but whose timeline is empty, through
// the spend statements production wires, and an owner whose only activity is an unpriced picture is one of them.
import { ownFunderOf } from "@orb/contracts/identity";
import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { dailyStats } from "@orb/db";
import { ID_PREFIX } from "@orb/kit/ids";
import { rebuildStatsTimelineOnBoot } from "@orb/server/entry/boot";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, makeAssetBytes } from "@orb/testkit/node/composed";
import { bootGrantFor } from "@orb/testkit/node/helpers";
import { eq } from "drizzle-orm";
import { allowCorpusEndpoint, HOST_KEY, IMAGE_MODEL, physicalExecution, seedImageBinding } from "../../../domain/imagery/verbs/imagery-policy-room.fixtures.ts";

const SECRET_BOX_KEY = Buffer.alloc(32, 3);

function bootStep(root: ServerTestHarness): Parameters<typeof rebuildStatsTimelineOnBoot>[0] {
  return { logger: root.logger, db: bootGrantFor(root.db), now: root.clock.now, idSource: root.idSource, signal: new AbortController().signal };
}

test("an owner whose only activity is an unpriced picture is healed when the timeline is missing", async () => {
  using wire = physicalExecution([]);
  await using root = await createServerHarness({ startJobs: false, providerFetch: wire.execute, secretBoxKey: SECRET_BOX_KEY });
  // A fresh painter with only an image connection: no room, no turn, no priced call.
  const painter = await root.requestPrincipalFor((await root.actor()).id);
  await allowCorpusEndpoint(root);
  const credential = await root.services.credentials.add({ principal: painter, provider: CUSTOM_OPENAI_PROVIDER_ID, key: HOST_KEY });
  await seedImageBinding(root, painter, credential.id);
  wire.images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
  await root.services.imagery.generatePicture({
    automationDepth: 0,
    signal: new AbortController().signal,
    caller: painter,
    mode: "free",
    prompt: "A loom at dusk.",
    funder: ownFunderOf(painter),
  });
  expect(await root.services.stats.overview(painter.userId)).toMatchObject({ costUsd: null, userTurns: 0, assistantTurns: 0 });
  expect((await root.services.stats.byModel(painter.userId)).find((row) => row.model === IMAGE_MODEL)).toMatchObject({ generations: 1, costUsd: null });

  await root.db.delete(dailyStats).where(eq(dailyStats.ownerId, painter.userId));
  expect(await rebuildStatsTimelineOnBoot(bootStep(root))).toBe(1);
  expect(await root.db.select().from(dailyStats).where(eq(dailyStats.ownerId, painter.userId))).not.toHaveLength(0);
  // The heal is idempotent: a timeline in place keeps the owner out of the next boot's sweep.
  expect(await rebuildStatsTimelineOnBoot(bootStep(root))).toBe(0);
});
