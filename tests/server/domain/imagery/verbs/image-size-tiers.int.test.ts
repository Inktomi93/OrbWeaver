// @subject packages/server/src/domain/imagery/verbs/generate-picture.ts
// @subject packages/server/src/domain/imagery/verbs/edit-image.ts
// A 2K or 4K size preset reaches a Google image model through generatePicture and editImage as the matching `imageSize`
// tier, and a model whose capability does not list that tier refuses the request by name before any provider call.
import { Buffer } from "node:buffer";
import { ownFunderOf } from "@orb/contracts/identity";
import { SIZE_PRESET_NAMES, sizePresetsOffered } from "@orb/contracts/imagery";
import { ID_PREFIX } from "@orb/kit/ids";
import { PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, makeAssetBytes } from "@orb/testkit/node/composed";
import { z } from "zod";

const PNG = "image/png";
const GOOGLE_KEY = "synthetic-google-key";
const TIERED_MODEL = "gemini-nano-banana-2.1";
const LITE_MODEL = "gemini-3.1-flash-lite-image";
const UNTIERED_MODEL = "gemini-2.5-flash-image";

/** The slice of Google's generateContent request this suite reads. */
const requestSchema = z.looseObject({
  generationConfig: z.looseObject({ imageConfig: z.record(z.string(), z.unknown()).optional() }),
});

/** A Google service that answers every image call with one picture and records the image config each call carried. */
function googleService(configs: (Record<string, unknown> | undefined)[], answer: () => Uint8Array): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "GET") {
      return Response.json({ models: [] });
    }
    configs.push(requestSchema.parse(await request.json()).generationConfig.imageConfig);
    return Response.json({
      candidates: [
        { content: { role: "model", parts: [{ inlineData: { mimeType: PNG, data: Buffer.from(answer()).toString("base64") } }] }, finishReason: "STOP" },
      ],
      usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 },
    });
  };
}

async function googleRoot(configs: (Record<string, unknown> | undefined)[], model: string, picture: () => Uint8Array): Promise<ServerTestHarness> {
  await using construction = new AsyncDisposableStack();
  const root = construction.use(
    await createServerHarness({
      startJobs: false,
      secretBoxKey: Buffer.alloc(32, 3),
      networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
      providerFetch: googleService(configs, picture),
    }),
  );
  const principal = await root.requestPrincipalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: "google", key: GOOGLE_KEY });
  const connection = await root.services.connection.create({ principal, providerId: "google", credentialId: credential.id, baseUrl: null, model });
  await root.services.connection.setBinding({ principal, task: "generateImage", connectionId: connection.id });
  construction.move();
  return root;
}

const ASKS = [
  { preset: "square2k", imageConfig: { aspectRatio: "1:1", imageSize: "2K" } },
  { preset: "portrait2k", imageConfig: { aspectRatio: "2:3", imageSize: "2K" } },
  { preset: "landscape4k", imageConfig: { aspectRatio: "3:2", imageSize: "4K" } },
  { preset: "portrait", imageConfig: { aspectRatio: "2:3", imageSize: "1K" } },
] as const;

test.for(ASKS)("generatePicture at $preset on a model with every tier sends $imageConfig", async ({ preset, imageConfig }, { ids }) => {
  const configs: (Record<string, unknown> | undefined)[] = [];
  await using root = await googleRoot(configs, TIERED_MODEL, () => makeAssetBytes(ids.typeId(ID_PREFIX.asset)));
  const caller = await root.requestPrincipalFor(root.ownerId);

  const picture = await root.services.imagery.generatePicture({
    caller,
    signal: new AbortController().signal,
    mode: "free",
    prompt: "a lantern over a harbour",
    size: preset,
    automationDepth: 0,
    funder: ownFunderOf(caller),
  });

  expect(picture.images).toHaveLength(1);
  expect(configs).toEqual([imageConfig]);
});

test("editImage at a 2K preset sends the source picture at the 2K tier", async ({ ids }) => {
  const configs: (Record<string, unknown> | undefined)[] = [];
  await using root = await googleRoot(configs, TIERED_MODEL, () => makeAssetBytes(ids.typeId(ID_PREFIX.asset)));
  const caller = await root.requestPrincipalFor(root.ownerId);
  const source = await root.services.assets.store({
    automationDepth: 0,
    principal: caller,
    bytes: makeAssetBytes(ids.typeId(ID_PREFIX.asset)),
    kind: "gallery",
    mime: PNG,
  });

  const edited = await root.services.imagery.editImage({
    caller,
    signal: new AbortController().signal,
    source: { assetId: source.assetId },
    instruction: "the same creature, wings out",
    size: "square2k",
  });

  expect(edited.images).toHaveLength(1);
  expect(configs).toEqual([{ aspectRatio: "1:1", imageSize: "2K" }]);
});

test.for([
  { model: UNTIERED_MODEL, preset: "square2k" },
  { model: LITE_MODEL, preset: "landscape4k" },
] as const)("a $preset picture on $model refuses by name before any provider call, and the plain preset still runs", async ({ model, preset }, { ids }) => {
  const configs: (Record<string, unknown> | undefined)[] = [];
  await using root = await googleRoot(configs, model, () => makeAssetBytes(ids.typeId(ID_PREFIX.asset)));
  const caller = await root.requestPrincipalFor(root.ownerId);
  const generate = (size: (typeof SIZE_PRESET_NAMES)[number]): ReturnType<typeof root.services.imagery.generatePicture> =>
    root.services.imagery.generatePicture({
      caller,
      signal: new AbortController().signal,
      mode: "free",
      prompt: "a lantern over a harbour",
      size,
      automationDepth: 0,
      funder: ownFunderOf(caller),
    });

  await expect(generate(preset)).rejects.toMatchObject({ name: "ImageSizeUnsupportedError", message: expect.stringContaining(model) });
  expect(configs).toEqual([]);
  expect((await generate("square")).images).toHaveLength(1);
  expect(configs).toHaveLength(1);
});

test("the presets a model offers are the plain ones plus each tier its capability lists", () => {
  expect(sizePresetsOffered(undefined)).toEqual(["square", "portrait", "landscape"]);
  expect(sizePresetsOffered(["1K"])).toEqual(["square", "portrait", "landscape"]);
  expect(sizePresetsOffered(["1K", "2K"])).toEqual(["square", "portrait", "landscape", "square2k", "portrait2k", "landscape2k"]);
  expect(sizePresetsOffered(["1K", "2K", "4K"])).toEqual([...SIZE_PRESET_NAMES]);
});
