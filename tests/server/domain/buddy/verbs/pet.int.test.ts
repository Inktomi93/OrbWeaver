// @subject packages/server/src/domain/buddy/verbs/pet.ts
// "Make your own" pet through the composed root and the tRPC door, with the image model scripted at its HTTP edge. The
// sheet is drawn on the caller's own image connection to the own-sheet atlas contract and is an asset the caller owns,
// so the hatch form takes it and nobody else's hatch does; a hatched buddy wears a new sheet at once; a switched-off
// instance draws nothing.

import { spawn } from "node:child_process";
import type { BuddyPet } from "@orb/contracts/buddy";
import { BUDDY_OWN_PET_PACK, BUDDY_OWN_SHEET_ROWS, BUDDY_PET_PACKS } from "@orb/contracts/buddy";
import { modelIdSchema } from "@orb/contracts/inference";
import { ID_PREFIX } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  makeAssetBytes,
} from "@orb/testkit/node/composed";
import { z } from "zod";
import { BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";
import { buddyModel } from "../buddy-model.ts";

const IMAGE_MODEL = modelIdSchema.parse("buddy-pet-image");
const imageRequestSchema = z.object({ prompt: z.string() });
const DESCRIPTION = "a moss-green owl with a lantern";
const PULSAR_PACK_ID = "pulsarcp-fantasy-creatures";

function imageWire(): { readonly execute: typeof fetch; readonly images: Uint8Array[]; readonly prompts: string[] } {
  const images: Uint8Array[] = [];
  const prompts: string[] = [];
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL, IMAGE_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images,
  });
  const execute: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "POST" && request.url.endsWith("/images/generations")) {
      prompts.push(imageRequestSchema.parse(await request.clone().json()).prompt);
    }
    return await provider.execute(request);
  };
  return { execute, images, prompts };
}

async function drawer(root: ServerTestHarness): Promise<{ readonly caller: Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>> }> {
  const member = await root.actor();
  const principal = await root.principalFor(member.id);
  const image = await root.services.connection.create({
    principal,
    providerId: "custom-openai",
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: IMAGE_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { context: { window: 32_000 }, output: { modalities: ["image"] } },
      features: { detectServer: false, images: "images-api" },
    },
  });
  await root.services.connection.setBinding({ principal, task: "generateImage", connectionId: image.id });
  return { caller: await root.internalCallerFor(member.id) };
}

test("a drawn sheet is the caller's own: the hatch form takes it, another user's hatch does not, and a hatched buddy wears a new one", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  const wire = imageWire();
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: wire.execute, startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const { caller } = await drawer(root);
  const other = await root.internalCallerFor((await root.actor()).id);
  wire.images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)), makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));

  // Before the hatch the sheet waits for the hatch form; the request asks for the user's creature on the atlas rows.
  const drawn = await caller.buddy.drawPet({ description: DESCRIPTION });
  expect(drawn).toMatchObject({ pack: BUDDY_OWN_PET_PACK });
  expect(wire.prompts).toHaveLength(1);
  expect(wire.prompts[0]).toContain(DESCRIPTION);
  expect(wire.prompts[0]).toContain(BUDDY_OWN_SHEET_ROWS.join(", "));

  // The sheet is the caller's: another user's hatch cannot name it, and the caller's can.
  await expect(other.buddy.hatch({ grants: [], connectionId: await buddyModel(other), pet: drawn })).toThrowTRPCError("NOT_FOUND");
  await expect(other.buddy.status()).resolves.toMatchObject({ hatched: false });
  await caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller), pet: drawn });
  await expect(caller.buddy.companion()).resolves.toMatchObject({ pet: drawn });

  // A hatched buddy wears a new sheet at once.
  const redrawn = await caller.buddy.drawPet({ description: "the same owl, wings spread" });
  expect(redrawn).not.toStrictEqual(drawn);
  await expect(caller.buddy.companion()).resolves.toMatchObject({ pet: redrawn });
});

test("a switched-off instance draws no pet and calls no image model", { tags: ["slow"], timeout: 120_000 }, async () => {
  const wire = imageWire();
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: wire.execute, startJobs: false });
  const { caller } = await drawer(root);
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: false } });
  wire.images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
  await expect(caller.buddy.drawPet({ description: DESCRIPTION })).toThrowTRPCError("BAD_REQUEST");
  expect(wire.prompts).toStrictEqual([]);
  // Positive control: the same caller draws once the instance switch is on.
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  await expect(caller.buddy.drawPet({ description: DESCRIPTION })).resolves.toMatchObject({ pack: BUDDY_OWN_PET_PACK });
  expect(wire.prompts).toHaveLength(1);
});

test("a hatched familiar changes its pet to a bundled creature or to its owner's sheet, and never to another user's", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  const wire = imageWire();
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: wire.execute, startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const { caller } = await drawer(root);
  const { caller: other } = await drawer(root);
  const early = await root.internalCallerFor((await root.actor()).id);
  wire.images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)), makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
  const mine = await caller.buddy.drawPet({ description: DESCRIPTION });
  const theirs = await other.buddy.drawPet({ description: DESCRIPTION });
  const [creature, held] = Object.entries(BUDDY_PET_PACKS[PULSAR_PACK_ID].creatures)[0] ?? [];
  if (creature === undefined || held === undefined) {
    throw new Error("the pack holds no creature");
  }
  const variant = "variants" in held ? held.variants[0] : undefined;
  const bundled: BuddyPet = { pack: PULSAR_PACK_ID, creature, ...(variant === undefined ? {} : { variant }) };

  // Not hatched: there is no familiar to dress.
  await expect(early.buddy.setPet({ pet: bundled })).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.notHatched } });

  await caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller), pet: mine });
  await caller.buddy.setPet({ pet: bundled });
  await expect(caller.buddy.companion()).resolves.toMatchObject({ pet: bundled });
  await caller.buddy.setPet({ pet: mine });
  await expect(caller.buddy.companion()).resolves.toMatchObject({ pet: mine });

  // Another user's sheet reads as an asset that does not exist, and the pet stays what it was.
  await expect(caller.buddy.setPet({ pet: theirs })).toThrowTRPCError("NOT_FOUND");
  await expect(caller.buddy.companion()).resolves.toMatchObject({ pet: mine });
});
