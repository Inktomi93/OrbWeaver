// @subject packages/inference/src/plan/media.ts
// @subject packages/inference/src/backends/openai-compat/images.ts
// The shared image reply reader, run through the executor: a reply with fewer pictures than asked is named, and the
// usage it reports is read in the images API's spelling, per-modality details included. The provider is scripted at
// the transport edge only.
import { CUSTOM_OPENAI_PROVIDER_ID, GENERATION_FLOOR, OPENROUTER_PROVIDER_ID, WARNING_CODE } from "@orb/contracts/inference";
import type { ProviderExecutor } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, generationCapability, wireConnection } from "../roles/runtime.fixtures.ts";

const IMAGE_MODEL = "acme/picture-1";
const PICTURE = "aGk=";
const ROUTER_KEY = "router-key";
const PROMPT = "a lake at dusk";
const TEXT_TOKENS = 7;
const IMAGE_IN_TOKENS = 258;
const CACHED_TOKENS = 3;
const IMAGE_OUT_TOKENS = 1056;

/** The images route answers one picture whatever count it was asked, with OpenAI's `input_tokens` usage. */
function onePicture(usage: Readonly<Record<string, unknown>>): typeof fetch {
  return (input, init) => {
    const request = new Request(input, init);
    return Promise.resolve(
      request.method === "GET" ? Response.json({ object: "list", data: [] }) : Response.json({ created: 1, data: [{ ["b64_json"]: PICTURE }], usage }),
    );
  };
}

async function generate(
  usage: Readonly<Record<string, unknown>>,
  n: number,
  providerId: typeof CUSTOM_OPENAI_PROVIDER_ID | typeof OPENROUTER_PROVIDER_ID = CUSTOM_OPENAI_PROVIDER_ID,
): ReturnType<ProviderExecutor["generateImage"]> {
  await using root = await createRuntimeRoot({ providerFetch: onePicture(usage) });
  const connection = await wireConnection(root, {
    task: "generateImage",
    providerId,
    ...(providerId === OPENROUTER_PROVIDER_ID ? { key: ROUTER_KEY } : {}),
    model: IMAGE_MODEL,
    capability: generationCapability({ output: { ...GENERATION_FLOOR.output, modalities: ["image"] } }),
    declaredFeatures: { images: "images-api" },
  });
  return await root.app.runtime.executor.generateImage({ signal: new AbortController().signal, connection, prompt: PROMPT, n });
}

test("a reply with fewer pictures than asked names the shortfall, and its usage details are read per modality", async () => {
  const result = await generate(
    {
      ["input_tokens"]: TEXT_TOKENS + IMAGE_IN_TOKENS,
      ["output_tokens"]: IMAGE_OUT_TOKENS,
      ["input_tokens_details"]: { ["text_tokens"]: TEXT_TOKENS, ["image_tokens"]: IMAGE_IN_TOKENS, ["cached_tokens"]: CACHED_TOKENS },
      ["output_tokens_details"]: { ["image_tokens"]: IMAGE_OUT_TOKENS },
    },
    2,
  );
  expect(result.images.map((image) => image.base64)).toEqual([PICTURE]);
  expect(result.warnings).toEqual([
    { code: WARNING_CODE.imageCountDropped, message: expect.stringContaining("asked for 2 images and the endpoint returned 1") },
  ]);
  expect(result.usage).toMatchObject({
    tokensIn: TEXT_TOKENS + IMAGE_IN_TOKENS,
    tokensOut: IMAGE_OUT_TOKENS,
    cacheReadTokens: CACHED_TOKENS,
    tokenDetails: {
      input: [
        { modality: "text", tokens: TEXT_TOKENS },
        { modality: "image", tokens: IMAGE_IN_TOKENS },
      ],
      output: [{ modality: "image", tokens: IMAGE_OUT_TOKENS }],
    },
  });
});

test("a reply that holds the count asked says nothing, and usage reads only the details it reports", async () => {
  const bare = await generate({ ["input_tokens"]: TEXT_TOKENS, ["output_tokens"]: IMAGE_OUT_TOKENS, ["output_tokens_details"]: {} }, 1);
  expect(bare.warnings).toEqual([]);
  expect(bare.usage).toMatchObject({ tokensIn: TEXT_TOKENS, tokensOut: IMAGE_OUT_TOKENS, tokenDetails: null });
  const inputOnly = await generate({ ["input_tokens"]: TEXT_TOKENS, ["input_tokens_details"]: { ["text_tokens"]: TEXT_TOKENS } }, 1);
  expect(inputOnly.usage.tokenDetails).toEqual({ input: [{ modality: "text", tokens: TEXT_TOKENS }] });
  const outputOnly = await generate({ ["output_tokens"]: IMAGE_OUT_TOKENS, ["output_tokens_details"]: { ["image_tokens"]: IMAGE_OUT_TOKENS } }, 1);
  expect(outputOnly.usage.tokenDetails).toEqual({ output: [{ modality: "image", tokens: IMAGE_OUT_TOKENS }] });
});

test("a request the plan refuses fails before it leaves, as an invalid request a retry cannot fix", async () => {
  const posts: string[] = [];
  const listing: typeof fetch = (input, init) => {
    const request = new Request(input, init);
    if (request.method !== "GET") {
      posts.push(request.url);
    }
    return Promise.resolve(Response.json({ object: "list", data: [] }));
  };
  await using root = await createRuntimeRoot({ providerFetch: listing });
  const connection = await wireConnection(root, {
    task: "generateImage",
    // OpenRouter's images route carries a ratio, so a ratio the row does not list is refused, not dropped.
    providerId: OPENROUTER_PROVIDER_ID,
    model: IMAGE_MODEL,
    capability: generationCapability({ output: { ...GENERATION_FLOOR.output, modalities: ["image"] }, image: { aspectRatios: ["1:1"] } }),
    declaredFeatures: { images: "images-api" },
  });
  const ask = { signal: new AbortController().signal, connection, prompt: PROMPT };
  await expect(root.app.runtime.executor.generateImage({ ...ask, aspectRatio: "16:9" })).rejects.toMatchObject({ kind: "invalid", retryable: false });
  expect(posts).toEqual([]);
});

test("the router's image route reads its usage in the chat spelling, per modality, and ignores the images API's keys", async () => {
  const result = await generate(
    {
      ["prompt_tokens"]: TEXT_TOKENS + IMAGE_IN_TOKENS,
      ["completion_tokens"]: IMAGE_OUT_TOKENS,
      ["prompt_tokens_details"]: { ["text_tokens"]: TEXT_TOKENS, ["image_tokens"]: IMAGE_IN_TOKENS, ["cached_tokens"]: CACHED_TOKENS },
      ["completion_tokens_details"]: { ["image_tokens"]: IMAGE_OUT_TOKENS },
      ["input_tokens"]: 1,
      ["output_tokens"]: 1,
    },
    1,
    OPENROUTER_PROVIDER_ID,
  );
  expect(result.usage).toMatchObject({
    tokensIn: TEXT_TOKENS + IMAGE_IN_TOKENS,
    tokensOut: IMAGE_OUT_TOKENS,
    cacheReadTokens: CACHED_TOKENS,
    tokenDetails: {
      input: [
        { modality: "text", tokens: TEXT_TOKENS },
        { modality: "image", tokens: IMAGE_IN_TOKENS },
      ],
      output: [{ modality: "image", tokens: IMAGE_OUT_TOKENS }],
    },
  });
});
