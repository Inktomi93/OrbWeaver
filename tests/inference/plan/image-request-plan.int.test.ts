// @subject packages/inference/src/plan/media.ts
// The image planner per wire: each wire carries the fields its witness row says it carries, spelled as that wire spells
// them, names each field it drops with a warning, and refuses by name what it cannot send. Every connection is resolved by
// production from stored rows; the planner is pure, so no case sends a request.

import { IMAGE_EDIT_REFERENCES_MAX } from "@orb/contracts/imagery";
import type { ResolvedWarning } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, GENERATION_FLOOR, OPENAI_PROVIDER_ID, OPENROUTER_PROVIDER_ID, WARNING_CODE, WIRE } from "@orb/contracts/inference";
import type { Resolved } from "@orb/inference";
import { ProviderError } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { GOOGLE_IMAGES, OPENAI_COMPAT_IMAGES, planImageRequest } from "#inference/plan/media.ts";
import { createRuntimeRoot, generationCapability, wireConnection } from "../roles/runtime.fixtures.ts";

type ImageAsk = Omit<Parameters<typeof planImageRequest>[0], "connection" | "signal">;

const IMAGE_MODEL = "acme/picture-1";
const NANO_BANANA = "gemini-nano-banana-2.1";
const INIT = new Uint8Array([1, 2, 3]);
const MASK = new Uint8Array([4, 5, 6]);
const REFERENCE = "data:image/png;base64,aGk=";
const RATIO = "16:9";
const SEED = 42;
const SIZE = { width: 1024, height: 1536 };
const PROMPT = "a lake at dusk";
const NEGATIVE = "people";
const FOLDED_PROMPT = `${PROMPT}\nDo not include: ${NEGATIVE}`;

/** Every field the request can state, so each wire's row is read in full. */
const FULL_ASK: ImageAsk = {
  prompt: PROMPT,
  negativePrompt: NEGATIVE,
  n: 2,
  size: SIZE,
  aspectRatio: RATIO,
  seed: SEED,
  edit: { image: INIT, mask: MASK, references: [REFERENCE] },
};

const EDITING_IMAGE_MODEL = generationCapability({ output: { ...GENERATION_FLOOR.output, modalities: ["image"] }, image: { edit: true } });

/** A model list on every read; the planner dials nothing. */
const listing: typeof fetch = () => Promise.resolve(Response.json({ object: "list", data: [], models: [] }));

/** The plan the backend that serves the connection's wire sends. */
function plan(connection: Resolved<"generateImage">, ask: ImageAsk): ReturnType<typeof planImageRequest> {
  const req = { ...ask, connection, signal: new AbortController().signal };
  return connection.wire === WIRE.googleGenerativeAi ? planImageRequest(req, GOOGLE_IMAGES) : planImageRequest(req, OPENAI_COMPAT_IMAGES);
}

function compatibleImages(
  root: ServerTestHarness,
  providerId: typeof CUSTOM_OPENAI_PROVIDER_ID | typeof OPENROUTER_PROVIDER_ID,
  arm: "images-api" | "chat-modalities",
): Promise<Resolved<"generateImage">> {
  return wireConnection(root, { task: "generateImage", providerId, model: IMAGE_MODEL, capability: EDITING_IMAGE_MODEL, declaredFeatures: { images: arm } });
}

const dropped = (field: "aspectRatio" | "seed", value: string | number): Readonly<Record<string, unknown>> => ({
  code: WARNING_CODE.imageFeatureDropped,
  message: expect.any(String),
  field,
  value,
});
const coded = (code: ResolvedWarning["code"]): Readonly<Record<string, unknown>> => ({ code, message: expect.any(String) });

test("OpenAI's images route sends the count, the pixel size and the mask, and names the ratio and seed it has no channel for", async () => {
  await using root = await createRuntimeRoot({ providerFetch: listing });
  expect(plan(await compatibleImages(root, CUSTOM_OPENAI_PROVIDER_ID, "images-api"), FULL_ASK)).toEqual({
    ok: true,
    wire: "openai-images",
    prompt: FOLDED_PROMPT,
    sources: [INIT, REFERENCE],
    asked: 2,
    n: 2,
    size: "1024x1536",
    mask: MASK,
    warnings: [dropped("aspectRatio", RATIO), dropped("seed", SEED)],
  });
});

test("OpenRouter's images route carries the ratio and the seed as well", async () => {
  await using root = await createRuntimeRoot({ providerFetch: listing });
  expect(plan(await compatibleImages(root, OPENROUTER_PROVIDER_ID, "images-api"), FULL_ASK)).toEqual({
    ok: true,
    wire: "openrouter-images",
    prompt: FOLDED_PROMPT,
    sources: [INIT, REFERENCE],
    seed: SEED,
    asked: 2,
    n: 2,
    size: "1024x1536",
    aspectRatio: RATIO,
    mask: MASK,
    warnings: [],
  });
});

test("an image-output chat model on a compatible server carries the seed and names the count, size, ratio and mask it drops", async () => {
  await using root = await createRuntimeRoot({ providerFetch: listing });
  expect(plan(await compatibleImages(root, CUSTOM_OPENAI_PROVIDER_ID, "chat-modalities"), FULL_ASK)).toEqual({
    ok: true,
    wire: "chat-modalities",
    prompt: FOLDED_PROMPT,
    sources: [INIT, REFERENCE],
    seed: SEED,
    asked: 1,
    warnings: [
      coded(WARNING_CODE.imageCountDropped),
      coded(WARNING_CODE.imageSizeDropped),
      dropped("aspectRatio", RATIO),
      coded(WARNING_CODE.imageEditDropped),
    ],
  });
});

test("an OpenRouter row defaults to its chat arm, which carries the ratio in its own body field", async () => {
  await using root = await createRuntimeRoot({ providerFetch: listing });
  const connection = await wireConnection(root, {
    task: "generateImage",
    providerId: OPENROUTER_PROVIDER_ID,
    model: IMAGE_MODEL,
    capability: EDITING_IMAGE_MODEL,
  });
  expect(plan(connection, { prompt: PROMPT, aspectRatio: RATIO, seed: SEED })).toEqual({
    ok: true,
    wire: "openrouter-chat-modalities",
    prompt: PROMPT,
    sources: [],
    seed: SEED,
    asked: 1,
    extraBody: { ["image_config"]: { ["aspect_ratio"]: RATIO } },
    warnings: [],
  });
});

test("two servers on the openai-compat wire plan one ask on the image arm each row states, with nothing declared", async () => {
  await using root = await createRuntimeRoot({ providerFetch: listing });
  const ask: ImageAsk = { prompt: PROMPT, n: 2 };
  const openai = await wireConnection(root, { task: "generateImage", providerId: OPENAI_PROVIDER_ID, model: IMAGE_MODEL, capability: EDITING_IMAGE_MODEL });
  const openrouter = await wireConnection(root, {
    task: "generateImage",
    providerId: OPENROUTER_PROVIDER_ID,
    model: IMAGE_MODEL,
    capability: EDITING_IMAGE_MODEL,
  });
  expect([openai.wire, openrouter.wire]).toEqual(["openai-compat", "openai-compat"]);
  expect(plan(openai, ask)).toMatchObject({ ok: true, wire: "openai-images", n: 2, warnings: [] });
  expect(plan(openrouter, ask)).toMatchObject({ ok: true, wire: "openrouter-chat-modalities", asked: 1, warnings: [coded(WARNING_CODE.imageCountDropped)] });
});

test("Google sends the ratio a pixel size has with the nearest size tier, carries the seed, and names the count it fixes at one", async () => {
  await using root = await createRuntimeRoot({ providerFetch: listing });
  const connection = await wireConnection(root, { task: "generateImage", providerId: "google", model: NANO_BANANA });
  const { edit: _edit, aspectRatio: _ratio, ...ask } = FULL_ASK;
  expect(plan(connection, ask)).toEqual({
    ok: true,
    wire: "google",
    prompt: FOLDED_PROMPT,
    sources: [],
    seed: SEED,
    asked: 1,
    imageConfig: { aspectRatio: "2:3", imageSize: "1K" },
    warnings: [coded(WARNING_CODE.imageCountDropped)],
  });
});

test("Google refuses a mask and a ratio its row does not list in one answer, naming both", async () => {
  await using root = await createRuntimeRoot({ providerFetch: listing });
  const connection = await wireConnection(root, { task: "generateImage", providerId: "google", model: NANO_BANANA });
  const refused = plan(connection, { prompt: PROMPT, aspectRatio: "7:3", edit: { image: INIT, mask: MASK } });
  expect(refused).toEqual({
    ok: false,
    refusals: [
      { cause: "feature-refused", message: expect.stringContaining("inpaint mask") },
      { cause: "ratio-unlisted", message: expect.stringContaining(`${NANO_BANANA} takes no 7:3 aspect ratio; it takes 1:1, `) },
    ],
  });
  // Positive control: the same model takes a listed ratio and no mask.
  expect(plan(connection, { prompt: PROMPT, aspectRatio: RATIO })).toMatchObject({ ok: true, imageConfig: { aspectRatio: RATIO } });
});

test("Google drops a ratio its row lists but the SDK does not take, with a warning, instead of sending a request the SDK refuses", async () => {
  await using root = await createRuntimeRoot({ providerFetch: listing });
  const connection = await wireConnection(root, {
    task: "generateImage",
    providerId: "google",
    model: NANO_BANANA,
    capability: generationCapability({ output: { ...GENERATION_FLOOR.output, modalities: ["image"] }, image: { aspectRatios: ["7:3", "1:1"] } }),
  });
  const planned = plan(connection, { prompt: PROMPT, aspectRatio: "7:3" });
  expect(planned).toMatchObject({ ok: true, warnings: [dropped("aspectRatio", "7:3")] });
  expect(planned).not.toHaveProperty("imageConfig");
  // Positive control: a ratio the SDK takes rides in `imageConfig` with no warning.
  expect(plan(connection, { prompt: PROMPT, aspectRatio: "1:1" })).toMatchObject({ ok: true, imageConfig: { aspectRatio: "1:1" }, warnings: [] });
});

test("a ratio the row does not list is refused on every wire that carries a ratio, not only Google's", async () => {
  await using root = await createRuntimeRoot({ providerFetch: listing });
  const connection = await wireConnection(root, {
    task: "generateImage",
    providerId: OPENROUTER_PROVIDER_ID,
    model: IMAGE_MODEL,
    capability: generationCapability({ output: { ...GENERATION_FLOOR.output, modalities: ["image"] }, image: { aspectRatios: ["1:1"] } }),
    declaredFeatures: { images: "images-api" },
  });
  expect(plan(connection, { prompt: PROMPT, aspectRatio: RATIO })).toEqual({
    ok: false,
    refusals: [{ cause: "ratio-unlisted", message: expect.stringContaining(`${IMAGE_MODEL} takes no ${RATIO} aspect ratio; it takes 1:1`) }],
  });
  expect(plan(connection, { prompt: PROMPT, aspectRatio: "1:1" })).toMatchObject({ ok: true, aspectRatio: "1:1" });
});

test("an edit on a model that cannot edit is dropped with a warning and the picture is made from the text", async () => {
  await using root = await createRuntimeRoot({ providerFetch: listing });
  const connection = await wireConnection(root, {
    task: "generateImage",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    model: IMAGE_MODEL,
    capability: generationCapability({ output: { ...GENERATION_FLOOR.output, modalities: ["image"] } }),
    declaredFeatures: { images: "images-api" },
  });
  expect(plan(connection, { prompt: PROMPT, edit: { image: INIT, mask: MASK } })).toEqual({
    ok: true,
    wire: "openai-images",
    prompt: PROMPT,
    sources: [],
    asked: 1,
    n: 1,
    warnings: [coded(WARNING_CODE.imageEditDropped)],
  });
});

test("a compatible row with no image arm, and a chat-only model, are refused with every reason", async () => {
  await using root = await createRuntimeRoot({ providerFetch: listing });
  const connection = await wireConnection(root, {
    task: "generateImage",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    model: IMAGE_MODEL,
    capability: generationCapability(),
  });
  expect(plan(connection, { prompt: PROMPT })).toEqual({
    ok: false,
    refusals: [
      { cause: "no-image-output", message: expect.stringContaining("does not produce images") },
      { cause: "no-image-wire", message: expect.stringContaining("declares no image-generation arm") },
    ],
  });
});

test("a chat wire warns only for what was asked: a count of one, an edit with no mask, and a mask with nothing to edit say nothing", async () => {
  await using root = await createRuntimeRoot({ providerFetch: listing });
  const connection = await compatibleImages(root, CUSTOM_OPENAI_PROVIDER_ID, "chat-modalities");
  const chat = { ok: true, wire: "chat-modalities", prompt: PROMPT, asked: 1 } as const;
  expect(plan(connection, { prompt: PROMPT, n: 1, edit: { image: INIT } })).toEqual({ ...chat, sources: [INIT], warnings: [] });
  // An edit that names a mask but carries no image this wire can use is made from the text; its mask is not a second warning.
  expect(plan(connection, { prompt: PROMPT, edit: { mask: MASK, references: [] } })).toEqual({
    ...chat,
    sources: [],
    warnings: [coded(WARNING_CODE.imageEditDropped)],
  });
  // Positive control: the count above two and the mask beside an image are each named.
  expect(plan(connection, { prompt: PROMPT, n: 2, edit: { image: INIT, mask: MASK } })).toEqual({
    ...chat,
    sources: [INIT],
    warnings: [coded(WARNING_CODE.imageCountDropped), coded(WARNING_CODE.imageEditDropped)],
  });
});

test("an empty negative prompt leaves the prompt bare, and the edit's references are clamped to the cap", async () => {
  await using root = await createRuntimeRoot({ providerFetch: listing });
  const references = Array.from({ length: IMAGE_EDIT_REFERENCES_MAX + 1 }, (_unused, at) => `${REFERENCE}${String(at)}`);
  expect(plan(await compatibleImages(root, OPENROUTER_PROVIDER_ID, "images-api"), { prompt: PROMPT, negativePrompt: "", edit: { references } })).toMatchObject({
    ok: true,
    prompt: PROMPT,
    sources: references.slice(0, IMAGE_EDIT_REFERENCES_MAX),
  });
});

// The executor's image verb refuses with the planner's reasons as data, so a caller reads which rule refused instead of parsing the joined sentence.
test("an image request the planner refuses reaches the caller with each refusing rule as its cause, and a different refusal carries its own", async () => {
  await using root = await createRuntimeRoot({ providerFetch: listing });
  const signal = new AbortController().signal;
  const refusalOf = async (connection: Resolved<"generateImage">, ask: ImageAsk): Promise<ProviderError> => {
    const failure = await root.app.runtime.executor.generateImage({ ...ask, connection, signal }).catch((error: unknown) => error);
    if (!(failure instanceof ProviderError)) {
      throw new Error("the refused image request did not reject with a ProviderError", { cause: failure });
    }
    return failure;
  };

  const google = await wireConnection(root, { task: "generateImage", providerId: "google", model: NANO_BANANA });
  const maskAndRatio = await refusalOf(google, { prompt: PROMPT, aspectRatio: "7:3", edit: { image: INIT, mask: MASK } });
  expect(maskAndRatio.kind).toBe("invalid");
  expect(maskAndRatio.imageRefusals?.map(({ cause }) => cause)).toEqual(["feature-refused", "ratio-unlisted"]);

  const chatOnly = await wireConnection(root, {
    task: "generateImage",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    model: IMAGE_MODEL,
    capability: generationCapability(),
  });
  expect((await refusalOf(chatOnly, { prompt: PROMPT })).imageRefusals?.map(({ cause }) => cause)).toEqual(["no-image-output", "no-image-wire"]);
});
