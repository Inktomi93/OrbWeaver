// A picture row whose image cost is stated estimated keeps that provenance through every door: the gallery's provenance
// read returns it as stored, the library export writes it as estimated, a restore of that export stores it as estimated,
// and the stats rebuild counts its cost as estimated spend rather than reported. A live generation never produces one.
// @subject packages/server/src/domain/imagery/persistence/portability-read.ts
// @subject packages/server/src/domain/imagery/persistence/portability-write.ts
// @subject packages/server/src/domain/stats/persistence/rebuild-from-canon.ts
// @subject packages/contracts/src/inference/usage.ts

import { modelIdSchema } from "@orb/contracts/inference";
import type { AssetId, UserId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_PROVIDER_ENDPOINT,
  exportLibrary,
  imageProvider,
  makeAssetBytes,
  plantRestoredEstimatedImageCost,
  restoreBundle,
  signedInBox,
} from "@orb/testkit/node/composed";
import { z } from "zod";

/** Asset ids restore verbatim, so the exporting box mints from its own band. */
const SOURCE_ID_CURSOR = 2 ** 29;
const IMAGE_MODEL = modelIdSchema.parse("ring-image-v1");
const IMAGE_COST_USD = 0.04;
const KINDS = ["assets", "imagery"] as const;
const exportedUsageSchema = z.object({ execution: z.object({ costUsd: z.number().nullable(), usage: z.object({ costProvenance: z.string().nullable() }) }) });

/** One picture through the owner's own image binding. */
async function generatedPicture(root: ServerTestHarness, pictures: Uint8Array[]): Promise<AssetId> {
  pictures.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
  const owner = await root.principalFor(root.ownerId);
  await root.services.settings.updateAppSettings({ principal: owner, partial: { privateEndpointAllowlist: [new URL(CORPUS_PROVIDER_ENDPOINT).hostname] } });
  const connection = await root.services.connection.create({
    principal: owner,
    providerId: "custom-openai",
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: IMAGE_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { context: { window: 32_000 }, output: { modalities: ["text", "image"] } },
      features: { images: "images-api", detectServer: false },
    },
  });
  await root.services.connection.setBinding({ principal: owner, task: "generateImage", connectionId: connection.id });
  const picture = await root.services.imagery.generatePicture({
    automationDepth: 0,
    signal: new AbortController().signal,
    caller: owner,
    mode: "free",
    prompt: "A lantern on a quiet pier.",
    n: 1,
  });
  const [image] = picture.images;
  if (image === undefined) {
    throw new Error("the image generation returned no picture");
  }
  return image.assetId;
}

/** What the picture's provenance read and the image model's stats row say about its cost, after a rebuild. */
async function costReadings(root: ServerTestHarness, ownerId: UserId, assetId: AssetId): Promise<unknown> {
  const provenance = await (await root.internalCallerFor(ownerId)).imagery.readProvenance({ assetId });
  await root.services.stats.reconcile(ownerId);
  const imageModel = (await root.services.stats.byModel(ownerId)).find((row) => row.model === IMAGE_MODEL);
  return {
    provenance: { costUsd: provenance?.costUsd, costProvenance: provenance?.usage.costProvenance },
    stats: { costUsd: imageModel?.costUsd, estimatedCostUsd: imageModel?.estimatedCostUsd },
  };
}

test("an image cost stated estimated exports as estimated, restores as estimated and counts as estimated spend", { tags: ["slow"] }, async () => {
  const pictures: Uint8Array[] = [];
  await using source = await signedInBox({ ids: createSeededIds(SOURCE_ID_CURSOR), providerFetch: imageProvider(IMAGE_MODEL, pictures) });
  const assetId = await generatedPicture(source, pictures);
  const exportedUsage = async (): Promise<unknown> => {
    const descriptor = source.app.portability.find((entity) => entity.kind === "imagery");
    if (descriptor === undefined) {
      throw new Error("production composition has no imagery portability descriptor");
    }
    const usage: { readonly costUsd: number | null; readonly costProvenance: string | null }[] = [];
    for await (const file of descriptor.exportAll(source.ownerId, () => undefined)) {
      const { execution } = exportedUsageSchema.parse(JSON.parse(new TextDecoder().decode(file.bytes)));
      usage.push({ costUsd: execution.costUsd, costProvenance: execution.usage.costProvenance });
    }
    return usage;
  };
  // The control: the generated row, whose provider stated no cost, exports with its provenance as stored.
  expect(await exportedUsage()).toEqual([{ costUsd: null, costProvenance: "unrecorded" }]);

  await plantRestoredEstimatedImageCost(source, source.ownerId, IMAGE_COST_USD);
  expect(await exportedUsage()).toEqual([{ costUsd: IMAGE_COST_USD, costProvenance: "estimated" }]);
  const estimated = {
    provenance: { costUsd: IMAGE_COST_USD, costProvenance: "estimated" },
    stats: { costUsd: IMAGE_COST_USD, estimatedCostUsd: IMAGE_COST_USD },
  };
  expect(await costReadings(source, source.ownerId, assetId)).toEqual(estimated);

  const bundle = await exportLibrary(source, KINDS);
  await using target = await signedInBox();
  expect(await restoreBundle(target, bundle)).toMatchObject({ status: "succeeded", failed: 0 });
  expect(await costReadings(target, target.ownerId, assetId)).toEqual(estimated);
});
