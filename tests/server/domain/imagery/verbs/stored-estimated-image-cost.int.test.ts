// A picture row an earlier restore stored with an estimated image cost still reads: the library export carries it with its
// provenance unrecorded, because a file cannot state an estimated image cost, the gallery's provenance read returns it
// as stored, and the stats rebuild counts its cost as estimated spend rather than reported.
// @subject packages/server/src/domain/imagery/persistence/portability-read.ts
// @subject packages/server/src/domain/stats/persistence/rebuild-from-canon.ts
// @subject packages/contracts/src/inference/usage.ts

import { ID_PREFIX } from "@orb/kit/ids";
import { createFrozenClock } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { makeAssetBytes, plantRestoredEstimatedImageCost, readLibraryExport, signedInBox } from "@orb/testkit/node/composed";
import { z } from "zod";
import { CAPTION, CAPTION_MODE, IMAGE_MODEL, physicalExecution, policyRoom } from "./imagery-policy-room.fixtures.ts";

const SECRET_BOX_KEY = Buffer.alloc(32, 3);
const IMAGE_COST_USD = 0.04;
const exportedUsageSchema = z.object({ execution: z.object({ costUsd: z.number().nullable(), usage: z.object({ costProvenance: z.string().nullable() }) }) });

test("an image cost an earlier restore stored as estimated exports as unrecorded, reads back as stored and counts as estimated spend", async () => {
  const clock = createFrozenClock();
  using wire = physicalExecution([CAPTION], () => clock.advance(1));
  await using root = await signedInBox({ clock, providerFetch: wire.execute, secretBoxKey: SECRET_BOX_KEY });
  const room = await policyRoom(root);
  wire.images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
  const picture = await root.services.imagery.generatePicture({
    automationDepth: 0,
    signal: new AbortController().signal,
    caller: room.host,
    mode: CAPTION_MODE,
    subjectCharacterId: room.character.id,
  });
  const [image] = picture.images;
  if (image === undefined) {
    throw new Error("the generation returned no picture");
  }
  const exportedUsage = async (): Promise<unknown> => {
    const descriptor = root.app.portability.find((entity) => entity.kind === "imagery");
    if (descriptor === undefined) {
      throw new Error("production composition has no imagery portability descriptor");
    }
    const usage: { readonly costUsd: number | null; readonly costProvenance: string | null }[] = [];
    for await (const file of descriptor.exportAll(room.host.userId, () => undefined)) {
      const { execution } = exportedUsageSchema.parse(JSON.parse(new TextDecoder().decode(file.bytes)));
      usage.push({ costUsd: execution.costUsd, costProvenance: execution.usage.costProvenance });
    }
    return usage;
  };
  // The control: the generated row, whose provider stated no cost, exports with its provenance as stored.
  expect(await exportedUsage()).toEqual([{ costUsd: null, costProvenance: "unrecorded" }]);

  await plantRestoredEstimatedImageCost(root, room.host.userId, IMAGE_COST_USD);
  expect(await exportedUsage()).toEqual([{ costUsd: IMAGE_COST_USD, costProvenance: "unrecorded" }]);
  // The whole library still exports: one stored row never takes the backup down.
  expect((await readLibraryExport(root)).files.size).toBeGreaterThan(0);

  const provenance = await (await root.internalCallerFor(room.host.userId)).imagery.readProvenance({ assetId: image.assetId });
  expect(provenance?.usage.costProvenance).toBe("estimated");

  await root.services.stats.reconcile(room.host.userId);
  const imageModel = (await root.services.stats.byModel(room.host.userId)).find((row) => row.model === IMAGE_MODEL);
  expect(imageModel).toMatchObject({ generations: 1, costUsd: IMAGE_COST_USD, estimatedCostUsd: IMAGE_COST_USD });
});
