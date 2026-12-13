// @subject packages/server/src/domain/imagery/verbs/edit-image.ts
// @subject packages/server/src/transport/trpc/routers/imagery.ts
// An image edit carries the owned pictures it is told to keep the look of: each reference is read through the owner
// gate and reaches the model's edit route beside the source, a picture another account owns refuses the edit before
// any request leaves, and the wire refuses more references than the edit wires send.
import type { Principal } from "@orb/contracts/identity";
import type { ImageAspectRatio } from "@orb/contracts/imagery";
import { IMAGE_EDIT_REFERENCES_MAX } from "@orb/contracts/imagery";
import { CUSTOM_OPENAI_PROVIDER_ID, WARNING_CODE, WIRE } from "@orb/contracts/inference";
import { ID_PREFIX } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { CORPUS_PROVIDER_ENDPOINT, createServerHarness, makeAssetBytes } from "@orb/testkit/node/composed";

const EDIT_MODEL = "edit-turbo";
const RATIO: ImageAspectRatio = "21:9";
const SEED = 7;
const PNG = "image/png";

/** A service that answers every edit with `answer` and records one entry per file the edit POST carried. */
function editService(posts: number[][], answer: Uint8Array): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "GET") {
      return Response.json({ object: "list", data: [{ id: EDIT_MODEL, object: "model" }] });
    }
    // A file part names its filename in its header; the byte counts are not under test here.
    posts.push([...(await request.text()).matchAll(/; filename="[^"]*"/gu)].map(() => 1));
    return Response.json({ created: 1, data: [{ ["b64_json"]: Buffer.from(answer).toString("base64") }] });
  };
}

/** The images-API edit model, bound as the owner's generateImage role. */
async function bindEditModel(root: ServerTestHarness, principal: Principal): Promise<void> {
  const connection = await root.services.connection.create({
    principal,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: EDIT_MODEL,
    declared: {
      kind: "generation",
      generation: { image: { edit: true }, context: { window: 32_000 }, output: { modalities: ["image"] } },
      server: { detectServer: false },
      routes: [
        { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { images: "images-api" } },
        { route: { wire: WIRE.openaiCompat, api: null, path: null }, features: { images: "images-api" } },
      ],
    },
  });
  await root.services.connection.setBinding({ principal, task: "generateImage", connectionId: connection.id });
}

test("an edit sends each owned reference beside its source, a reference another account owns refuses it before a request leaves, and the wire caps the count", async ({
  ids,
}) => {
  const posts: number[][] = [];
  await using root = await createServerHarness({ providerFetch: editService(posts, makeAssetBytes(ids.typeId(ID_PREFIX.asset))) });
  const principal = await root.requestPrincipalFor(root.ownerId);
  const caller = await root.internalCallerFor(root.ownerId);
  await bindEditModel(root, principal);
  const store = async (owner: typeof principal): Promise<{ readonly assetId: Awaited<ReturnType<typeof root.services.assets.store>>["assetId"] }> =>
    await root.services.assets.store({ automationDepth: 0, principal: owner, bytes: makeAssetBytes(ids.typeId(ID_PREFIX.asset)), kind: "gallery", mime: PNG });
  const source = await store(principal);
  const reference = await store(principal);
  const stranger = await root.requestPrincipalFor((await root.actor()).id);
  const foreign = await store(stranger);
  const instruction = "Keep her look, in the rain.";

  expect((await caller.imagery.editImage({ sourceAssetId: source.assetId, instruction })).images).toHaveLength(1);
  expect((await caller.imagery.editImage({ sourceAssetId: source.assetId, instruction, referenceAssetIds: [reference.assetId] })).images).toHaveLength(1);
  expect(posts.map((files) => files.length)).toEqual([1, 2]);

  await expect(caller.imagery.editImage({ sourceAssetId: source.assetId, instruction, referenceAssetIds: [foreign.assetId] })).rejects.toMatchObject({
    code: "NOT_FOUND",
  });
  const tooMany = Array.from({ length: IMAGE_EDIT_REFERENCES_MAX + 1 }, () => reference.assetId);
  await expect(caller.imagery.editImage({ sourceAssetId: source.assetId, instruction, referenceAssetIds: tooMany })).rejects.toMatchObject({
    code: "BAD_REQUEST",
  });
  expect(posts).toHaveLength(2);
});

test("an edit asked for a ratio and a seed on an images API with no channel for either names each field and the value it was asked for", async ({ ids }) => {
  const posts: number[][] = [];
  const pixels = makeAssetBytes(ids.typeId(ID_PREFIX.asset));
  await using root = await createServerHarness({ providerFetch: editService(posts, pixels) });
  const principal = await root.requestPrincipalFor(root.ownerId);
  await bindEditModel(root, principal);
  const edit = { caller: principal, source: { bytes: pixels }, instruction: "Keep her look, in the rain.", signal: new AbortController().signal };

  const stated = await root.services.imagery.editImage({ ...edit, aspectRatio: RATIO, seed: SEED });
  expect(stated.warnings).toEqual([
    { code: WARNING_CODE.imageFeatureDropped, detail: expect.stringContaining(EDIT_MODEL), field: "aspectRatio", value: RATIO },
    { code: WARNING_CODE.imageFeatureDropped, detail: expect.stringContaining(EDIT_MODEL), field: "seed", value: SEED },
  ]);

  // The control: the same edit asking for neither warns of nothing, so the two warnings above came from what the caller stated.
  expect((await root.services.imagery.editImage(edit)).warnings).toEqual([]);
});
