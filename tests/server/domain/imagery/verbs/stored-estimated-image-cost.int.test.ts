// An image cost a restored file states keeps its provenance through every door. The restore stores it as stated, the
// gallery's provenance read returns it, the library export writes it back as stated, and the stats rebuild counts an
// estimated cost as estimated spend and a measured one as reported. A live generation never produces an estimated one.
// @subject packages/server/src/domain/imagery/persistence/portability-read.ts
// @subject packages/server/src/domain/imagery/persistence/portability-write.ts
// @subject packages/server/src/domain/stats/persistence/rebuild-from-canon.ts
// @subject packages/contracts/src/inference/usage.ts

import type { TokenProvenance } from "@orb/contracts/chat";
import { ownFunderOf } from "@orb/contracts/identity";
import type { PortableImageryCall } from "@orb/contracts/imagery";
import { portableImageryCallSchema } from "@orb/contracts/imagery";
import { CUSTOM_OPENAI_PROVIDER_ID, modelIdSchema, WIRE } from "@orb/contracts/inference";
import type { PortableFile } from "@orb/contracts/portability";
import type { AssetId, UserId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { CORPUS_PROVIDER_ENDPOINT, exportLibrary, imageProvider, makeAssetBytes, restoreBundle, signedInBox } from "@orb/testkit/node/composed";
import { z } from "zod";

/** Asset ids restore verbatim, so the exporting box mints from its own band. */
const SOURCE_ID_CURSOR = 2 ** 29;
const IMAGE_MODEL = modelIdSchema.parse("ring-image-v1");
// Unequal, so a share counted from the wrong picture reads as a different figure.
const ESTIMATED_COST_USD = 0.04;
const MEASURED_COST_USD = 0.01;
const FILENAME = "call.json";
// The file's envelope, which the portable call schema does not carry: kept as the export wrote it.
const fileEnvelopeSchema = z.looseObject({ execution: z.unknown(), images: z.unknown() });

/** The owner's image binding, then `n` pictures through it; the pictures' asset ids. */
async function generatedPictures(root: ServerTestHarness, pictures: Uint8Array[], n: number): Promise<readonly AssetId[]> {
  const owner = await root.requestPrincipalFor(root.ownerId);
  await root.services.settings.updateAppSettings({ principal: owner, partial: { privateEndpointAllowlist: [new URL(CORPUS_PROVIDER_ENDPOINT).hostname] } });
  const connection = await root.services.connection.create({
    principal: owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: IMAGE_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { context: { window: 32_000 }, output: { modalities: ["text", "image"] } },
      server: { detectServer: false },
      routes: [
        { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { images: "images-api" } },
        { route: { wire: WIRE.openaiCompat, api: null, path: null }, features: { images: "images-api" } },
      ],
    },
  });
  await root.services.connection.setBinding({ principal: owner, task: "generateImage", connectionId: connection.id });
  const assetIds: AssetId[] = [];
  for (let picture = 0; picture < n; picture += 1) {
    pictures.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
    const generated = await root.services.imagery.generatePicture({
      automationDepth: 0,
      signal: new AbortController().signal,
      caller: owner,
      mode: "free",
      prompt: `A lantern on a quiet pier, take ${picture}.`,
      n: 1,
      funder: ownFunderOf(owner),
    });
    assetIds.push(...generated.images.map((image) => image.assetId));
  }
  return assetIds;
}

async function exportedImagery(root: ServerTestHarness): Promise<readonly PortableFile[]> {
  const descriptor = present(root.app.portability.find((entity) => entity.kind === "imagery"));
  const files: PortableFile[] = [];
  for await (const file of descriptor.exportAll(root.ownerId, () => undefined)) {
    files.push(file);
  }
  return files;
}

/** The file's envelope, and the call it carries. */
function parsedFile(file: PortableFile): { readonly envelope: z.infer<typeof fileEnvelopeSchema>; readonly call: PortableImageryCall } {
  const envelope = fileEnvelopeSchema.parse(JSON.parse(new TextDecoder().decode(file.bytes)));
  return { envelope, call: portableImageryCallSchema.parse({ execution: envelope.execution, images: envelope.images }) };
}

/** The exported file stating `costUsd` as `costProvenance`, as a file's author would write it. */
function statedAs(file: PortableFile, costUsd: number, costProvenance: TokenProvenance): { readonly file: PortableFile; readonly call: PortableImageryCall } {
  const { envelope, call: exported } = parsedFile(file);
  const call: PortableImageryCall = {
    ...exported,
    execution: { ...exported.execution, costUsd, usage: { ...exported.execution.usage, costProvenance } },
  };
  return { call, file: { filename: FILENAME, bytes: new TextEncoder().encode(JSON.stringify({ ...envelope, ...call })) } };
}

/** What a picture's provenance read says about its cost. */
async function provenanceOf(root: ServerTestHarness, ownerId: UserId, assetId: AssetId): Promise<unknown> {
  const provenance = await (await root.internalCallerFor(ownerId)).imagery.readProvenance({ assetId });
  return { costUsd: provenance?.costUsd, costProvenance: provenance?.usage.costProvenance };
}

test("an image cost a restored file states keeps its provenance, and only an estimated one counts as estimated spend", { tags: ["slow"] }, async () => {
  const pictures: Uint8Array[] = [];
  await using source = await signedInBox({ ids: createSeededIds(SOURCE_ID_CURSOR), providerFetch: imageProvider(IMAGE_MODEL, pictures) });
  await generatedPictures(source, pictures, 2);
  const generated = await exportedImagery(source);
  const [first, second] = generated;
  // The control: a generated picture whose provider stated no cost exports with its provenance as stored.
  expect(generated.map((file) => parsedFile(file).call.execution.usage.costProvenance)).toEqual(["unrecorded", "unrecorded"]);

  await using target = await signedInBox();
  expect(await restoreBundle(target, await exportLibrary(source, ["assets"]))).toMatchObject({ status: "succeeded", failed: 0 });
  const estimated = statedAs(present(first), ESTIMATED_COST_USD, "estimated");
  const measured = statedAs(present(second), MEASURED_COST_USD, "measured");
  const descriptor = present(target.app.portability.find((entity) => entity.kind === "imagery"));
  expect(await descriptor.importFile(target.ownerId, estimated.file)).toMatchObject({ ok: true });
  expect(await descriptor.importFile(target.ownerId, measured.file)).toMatchObject({ ok: true });

  const estimatedAsset = present(estimated.call.images[0]).assetId;
  const measuredAsset = present(measured.call.images[0]).assetId;
  expect(await provenanceOf(target, target.ownerId, estimatedAsset)).toEqual({ costUsd: ESTIMATED_COST_USD, costProvenance: "estimated" });
  expect(await provenanceOf(target, target.ownerId, measuredAsset)).toEqual({ costUsd: MEASURED_COST_USD, costProvenance: "measured" });
  // The library export writes both back as stated.
  const reexported = (await exportedImagery(target)).map((file) => parsedFile(file).call.execution);
  expect(reexported.map((execution) => execution.usage.costProvenance).toSorted((a, b) => (a ?? "").localeCompare(b ?? ""))).toEqual(["estimated", "measured"]);
  expect(reexported.map((execution) => execution.costUsd).toSorted((a, b) => (a ?? 0) - (b ?? 0))).toEqual([MEASURED_COST_USD, ESTIMATED_COST_USD]);

  // Recompute counts the estimated picture's cost as estimated and the measured one's as reported.
  await target.services.stats.reconcile(target.ownerId);
  const imageModel = (await target.services.stats.byModel(target.ownerId)).find((row) => row.model === IMAGE_MODEL);
  expect(imageModel?.generations).toBe(2);
  expect(imageModel?.costUsd).toBeCloseTo(ESTIMATED_COST_USD + MEASURED_COST_USD, 12);
  expect(imageModel?.estimatedCostUsd).toBeCloseTo(ESTIMATED_COST_USD, 12);
});
