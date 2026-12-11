// @subject packages/inference/src/backends/google/images.ts
// A Google image request sends its source image and reference pictures as input parts, names the output size as an
// `imageSize` tier beside the aspect ratio when the model takes one, and a second turn that edits the first turn's
// picture sends that picture back as its input. The provider's HTTP edge is scripted; no call leaves the process.
// Model ids: gemini-2.5-flash-image stays as the legacy control that an edit chain must still take.
import { Buffer } from "node:buffer";
import { ID_PREFIX } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { makeAssetBytes } from "@orb/testkit/node/composed";
import { z } from "zod";
import { settledProviderError } from "../../conformance/runtime.fixtures.ts";
import type { WireConnectionInput } from "../../roles/runtime.fixtures.ts";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

const NANO_BANANA = "gemini-nano-banana-2.1";
const FLASH_IMAGE = "gemini-3.1-flash-image";
const LEGACY_FLASH_IMAGE = "gemini-2.5-flash-image";
const BASE64 = "base64";

/** The slice of Google's generateContent request this suite reads: the parts of each turn and the image config. */
const requestSchema = z.looseObject({
  contents: z.array(z.looseObject({ parts: z.array(z.looseObject({ inlineData: z.looseObject({ data: z.string() }).optional() })) })),
  generationConfig: z.looseObject({ imageConfig: z.record(z.string(), z.unknown()).optional() }),
});

interface Posted {
  /** The base64 of each input picture, in the order the request carried them. */
  readonly pictures: readonly string[];
  readonly imageConfig: Record<string, unknown> | undefined;
}

/** A Google service that answers every generateContent call with `answer` and records what each call carried. */
function service(posts: Posted[], answer: () => Uint8Array): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "GET") {
      return Response.json({ models: [] });
    }
    const body = requestSchema.parse(await request.json());
    posts.push({
      pictures: body.contents.flatMap(({ parts }) => parts.flatMap(({ inlineData }) => (inlineData === undefined ? [] : [inlineData.data]))),
      imageConfig: body.generationConfig.imageConfig,
    });
    return Response.json({
      candidates: [
        { content: { role: "model", parts: [{ inlineData: { mimeType: "image/png", data: Buffer.from(answer()).toString(BASE64) } }] }, finishReason: "STOP" },
      ],
      usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 },
    });
  };
}

function connectionFor(
  root: ServerTestHarness,
  model: string,
  extras?: WireConnectionInput<"generateImage">["extras"],
): ReturnType<typeof wireConnection<"generateImage">> {
  return wireConnection(root, { task: "generateImage", providerId: "google", model, ...(extras === undefined ? {} : { extras }) });
}

const base64Of = (bytes: Uint8Array): string => Buffer.from(bytes).toString(BASE64);

/** A Google service that records each call's whole `generationConfig`, so a field that was never sent is absent from it. */
function configService(configs: Record<string, unknown>[], answer: () => Uint8Array): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "GET") {
      return Response.json({ models: [] });
    }
    configs.push(z.looseObject({ generationConfig: z.record(z.string(), z.unknown()) }).parse(await request.json()).generationConfig);
    return Response.json({
      candidates: [
        { content: { role: "model", parts: [{ inlineData: { mimeType: "image/png", data: Buffer.from(answer()).toString(BASE64) } }] }, finishReason: "STOP" },
      ],
      usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 },
    });
  };
}

test("an edit carries its source image and reference to Google as input parts, in that order, at the size asked", async () => {
  const posts: Posted[] = [];
  await using root = await createRuntimeRoot({ providerFetch: service(posts, () => makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset))) });
  const connection = await connectionFor(root, NANO_BANANA);
  const source = makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset));
  const reference = makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset));

  await root.app.runtime.executor.generateImage({
    signal: new AbortController().signal,
    connection,
    prompt: "the same creature, mid-hatch",
    size: { width: 2048, height: 2048 },
    edit: { image: source, references: [reference] },
  });

  expect(posts).toEqual([{ pictures: [base64Of(source), base64Of(reference)], imageConfig: { aspectRatio: "1:1", imageSize: "2K" } }]);
});

test("a second turn that edits the first turn's picture sends that picture as its input", async () => {
  const posts: Posted[] = [];
  const answers: Uint8Array[] = [];
  await using root = await createRuntimeRoot({
    providerFetch: service(posts, () => {
      const picture = makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset));
      answers.push(picture);
      return picture;
    }),
  });
  const connection = await connectionFor(root, NANO_BANANA);
  const canonical = makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset));
  const run = (image: Uint8Array): ReturnType<typeof root.app.runtime.executor.generateImage> =>
    root.app.runtime.executor.generateImage({
      signal: new AbortController().signal,
      connection,
      prompt: "edit the pose",
      size: { width: 1024, height: 1024 },
      edit: { image },
    });

  const first = await run(canonical);
  const firstImage = first.images[0]?.base64;
  expect(firstImage).toBe(base64Of(answers[0] ?? new Uint8Array()));
  await run(Buffer.from(firstImage ?? "", BASE64));

  expect(posts.map(({ pictures }) => pictures)).toEqual([[base64Of(canonical)], [firstImage]]);
});

test.for([
  { model: NANO_BANANA, width: 1024, height: 1024, imageConfig: { aspectRatio: "1:1", imageSize: "1K" } },
  { model: NANO_BANANA, width: 4096, height: 4096, imageConfig: { aspectRatio: "1:1", imageSize: "4K" } },
  { model: NANO_BANANA, width: 1024, height: 1536, imageConfig: { aspectRatio: "2:3", imageSize: "1K" } },
  { model: NANO_BANANA, width: 2048, height: 3072, imageConfig: { aspectRatio: "2:3", imageSize: "2K" } },
  // 512 is a Gemini 3.1 Flash Image tier only; Nano Banana 2.1 answers the nearest tier it has.
  { model: NANO_BANANA, width: 512, height: 512, imageConfig: { aspectRatio: "1:1", imageSize: "1K" } },
  { model: FLASH_IMAGE, width: 512, height: 512, imageConfig: { aspectRatio: "1:1", imageSize: "512" } },
  // A model with no size tier keeps its fixed output size and is sent the aspect ratio alone.
  { model: LEGACY_FLASH_IMAGE, width: 2048, height: 2048, imageConfig: { aspectRatio: "1:1" } },
])("$model asked for $width by $height is sent $imageConfig", async ({ model, width, height, imageConfig }) => {
  const posts: Posted[] = [];
  await using root = await createRuntimeRoot({ providerFetch: service(posts, () => makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset))) });
  const connection = await connectionFor(root, model);

  await root.app.runtime.executor.generateImage({ signal: new AbortController().signal, connection, prompt: "a cocoon", size: { width, height } });

  expect(posts.map((post) => post.imageConfig)).toEqual([imageConfig]);
});

test("a size whose aspect ratio the model does not take refuses by name before a request leaves, and a ratio it takes goes through", async () => {
  const posts: Posted[] = [];
  await using root = await createRuntimeRoot({ providerFetch: service(posts, () => makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset))) });
  const connection = await connectionFor(root, NANO_BANANA);
  const generate = (width: number, height: number): ReturnType<typeof root.app.runtime.executor.generateImage> =>
    root.app.runtime.executor.generateImage({ signal: new AbortController().signal, connection, prompt: "a cocoon", size: { width, height } });

  await expect(generate(1000, 777)).rejects.toMatchObject({
    kind: "invalid",
    message: expect.stringContaining(`${NANO_BANANA} takes no 1000:777 aspect ratio`),
  });
  expect(posts).toEqual([]);
  await generate(1920, 1080);
  expect(posts.map((post) => post.imageConfig)).toEqual([{ aspectRatio: "16:9", imageSize: "1K" }]);
});

test.for([
  // The connection's own image config survives next to the size's keys.
  { model: LEGACY_FLASH_IMAGE, extra: { imageSize: "2K" }, imageConfig: { aspectRatio: "1:1", imageSize: "2K" } },
  // The size names the tier itself, so it wins that key over the connection's.
  { model: NANO_BANANA, extra: { imageSize: "4K" }, imageConfig: { aspectRatio: "1:1", imageSize: "1K" } },
])("a size merges into a connection's image config extra on $model", async ({ model, extra, imageConfig }) => {
  const posts: Posted[] = [];
  await using root = await createRuntimeRoot({ providerFetch: service(posts, () => makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset))) });
  const connection = await connectionFor(root, model, { imageConfig: extra });

  await root.app.runtime.executor.generateImage({ signal: new AbortController().signal, connection, prompt: "a cocoon", size: { width: 1024, height: 1024 } });

  expect(posts.map((post) => post.imageConfig)).toEqual([imageConfig]);
});

test("a stated ratio and seed ride the generation config: the ratio beats the size's own, the size still picks the tier, and a zero seed is sent", async () => {
  const configs: Record<string, unknown>[] = [];
  await using root = await createRuntimeRoot({ providerFetch: configService(configs, () => makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset))) });
  const connection = await connectionFor(root, NANO_BANANA);
  const generate = (asked: {
    readonly aspectRatio?: "16:9" | "21:9";
    readonly seed?: number;
    readonly size?: { width: number; height: number };
  }): Promise<unknown> => root.app.runtime.executor.generateImage({ signal: new AbortController().signal, connection, prompt: "a cocoon", ...asked });

  await generate({ aspectRatio: "21:9", seed: 7 });
  await generate({ aspectRatio: "16:9", seed: 0, size: { width: 2048, height: 2048 } });
  // The control: a request that states neither sends neither, so the values above came from the request.
  await generate({});

  expect(configs).toEqual([
    { seed: 7, imageConfig: { aspectRatio: "21:9" }, responseModalities: ["TEXT", "IMAGE"] },
    { seed: 0, imageConfig: { aspectRatio: "16:9", imageSize: "2K" }, responseModalities: ["TEXT", "IMAGE"] },
    { responseModalities: ["TEXT", "IMAGE"] },
  ]);
});

test("a stated ratio the model does not take refuses by name before a request leaves", async () => {
  const configs: Record<string, unknown>[] = [];
  await using root = await createRuntimeRoot({ providerFetch: configService(configs, () => makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset))) });
  const connection = await connectionFor(root, NANO_BANANA);

  await expect(
    root.app.runtime.executor.generateImage({ signal: new AbortController().signal, connection, prompt: "a cocoon", aspectRatio: "7:3" }),
  ).rejects.toMatchObject({ kind: "invalid", message: expect.stringContaining(`${NANO_BANANA} takes no 7:3 aspect ratio;`) });
  expect(configs).toEqual([]);
});

test("a Google reply that ran and made no picture is a final server error, never retried", async () => {
  const providerFetch: typeof fetch = (input, init) =>
    Promise.resolve(
      new Request(input, init).method === "GET"
        ? Response.json({ models: [] })
        : Response.json({
            candidates: [{ content: { role: "model", parts: [{ text: "no" }] }, finishReason: "STOP" }],
            usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 },
          }),
    );
  await using root = await createRuntimeRoot({ providerFetch });
  const connection = await connectionFor(root, NANO_BANANA);
  const { error } = await settledProviderError(() =>
    root.app.runtime.executor.generateImage({ signal: new AbortController().signal, connection, prompt: "a cocoon" }),
  );
  expect(error).toMatchObject({ kind: "server", retryable: false });
});
