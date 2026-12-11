// @subject packages/inference/src/backends/openai-compat/images.ts
// An image edit on the wire. The router's own `/images` route is sent the ratio, the seed and each edit source as an
// `input_references` entry (the picture as bytes read to a data URL, a data-URL reference as written), reports the
// router's own charge as the call's measured cost, and takes no mask. The images API takes image bytes or a data URL, so a
// remote reference URL is refused before any send. An image-output chat model carries each source as an `image_url` part
// ahead of the prompt. Entry: the executor's `generateImage`, the host scripted.
import { CUSTOM_OPENAI_PROVIDER_ID, GENERATION_FLOOR, OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import { isPlainObject } from "@orb/kit/guards";
import { ID_PREFIX } from "@orb/kit/ids";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { makeSizedImageBytes } from "@orb/testkit/node/composed";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { recordRequest } from "@orb/testkit/node/helpers";
import { settledProviderError } from "../../conformance/runtime.fixtures.ts";
import { createRuntimeRoot, generationCapability, wireConnection } from "../../roles/runtime.fixtures.ts";

const IMAGE_MODEL = "acme/picture-1";
const PICTURE = "aGk=";
const REFERENCE = `data:image/png;base64,${PICTURE}`;
const PROMPT = "the same person, in the rain";
const CHARGE_USD = 0.04;
const EDITING_IMAGE_MODEL = generationCapability({ output: { ...GENERATION_FLOOR.output, modalities: ["image"] }, image: { edit: true } });

interface Host {
  readonly posts: RecordedRequest[];
  readonly providerFetch: typeof fetch;
}

/** A host that answers every POST with one picture and the router's charge, and records each request it received. */
function host(reply: object): Host {
  const posts: RecordedRequest[] = [];
  return {
    posts,
    providerFetch: async (input, init): Promise<Response> => {
      const request = new Request(input, init);
      if (request.method === "GET") {
        return Response.json({ object: "list", data: [] });
      }
      posts.push(await recordRequest(request));
      return Response.json(reply);
    },
  };
}

type Arm = "images-api" | "chat-modalities";

function imageConnection(
  root: ServerTestHarness,
  providerId: typeof OPENROUTER_PROVIDER_ID | typeof CUSTOM_OPENAI_PROVIDER_ID,
  arm: Arm,
): ReturnType<typeof wireConnection<"generateImage">> {
  return wireConnection(root, {
    task: "generateImage",
    providerId,
    model: IMAGE_MODEL,
    ...(providerId === CUSTOM_OPENAI_PROVIDER_ID ? { baseUrl: "http://box.local:8080/v1" } : {}),
    capability: EDITING_IMAGE_MODEL,
    declaredFeatures: { images: arm },
  });
}

const dataUrlOf = (url: unknown): string => (typeof url === "string" ? url : "");
const referenceUrls = (body: RecordedRequest["body"]): readonly unknown[] =>
  Array.isArray(body["input_references"])
    ? body["input_references"].map((entry) => (isPlainObject(entry) && isPlainObject(entry["image_url"]) ? entry["image_url"]["url"] : undefined))
    : [];

test("a router edit sends the ratio, the seed and each source as an input reference, and records the router's own charge as the call's cost", async () => {
  const { posts, providerFetch } = host({ data: [{ ["b64_json"]: PICTURE }], usage: { ["prompt_tokens"]: 20, ["completion_tokens"]: 1290, cost: CHARGE_USD } });
  await using root = await createRuntimeRoot({ providerFetch });
  const connection = await imageConnection(root, OPENROUTER_PROVIDER_ID, "images-api");
  const source = makeSizedImageBytes(root.idSource.typeId(ID_PREFIX.asset), 2, 2);
  const result = await root.app.runtime.executor.generateImage({
    signal: new AbortController().signal,
    connection,
    prompt: PROMPT,
    aspectRatio: "16:9",
    seed: 42,
    edit: { image: source, references: [REFERENCE] },
  });

  expect(posts).toHaveLength(1);
  const [post] = posts;
  expect(new URL(post?.url ?? "https://none.test").pathname).toMatch(/\/images$/u);
  expect(post?.body).toMatchObject({ model: IMAGE_MODEL, prompt: PROMPT, n: 1, ["aspect_ratio"]: "16:9", seed: 42 });
  const urls = referenceUrls(post?.body ?? {});
  expect(urls).toHaveLength(2);
  // The picture's bytes are read to a data URL; a reference already written as one goes out as written.
  expect(dataUrlOf(urls[0])).toMatch(/^data:image\/(?:png|jpeg|webp);base64,/u);
  expect(urls[1]).toBe(REFERENCE);
  expect(result.images).toHaveLength(1);
  expect(result.usage).toMatchObject({ costUsd: CHARGE_USD, costProvenance: "measured", tokensIn: 20, tokensOut: 1290 });
});

test("a router image request with no edit sends no input references, and one that names a mask is refused before any send", async () => {
  const { posts, providerFetch } = host({ data: [{ ["b64_json"]: PICTURE }] });
  await using root = await createRuntimeRoot({ providerFetch });
  const connection = await imageConnection(root, OPENROUTER_PROVIDER_ID, "images-api");
  await root.app.runtime.executor.generateImage({ signal: new AbortController().signal, connection, prompt: PROMPT });
  expect(posts).toHaveLength(1);
  expect(present(posts[0]).body).not.toHaveProperty("input_references");

  const mask = makeSizedImageBytes(root.idSource.typeId(ID_PREFIX.asset), 2, 2);
  const { error } = await settledProviderError(() =>
    root.app.runtime.executor.generateImage({
      signal: new AbortController().signal,
      connection,
      prompt: PROMPT,
      edit: { image: makeSizedImageBytes(root.idSource.typeId(ID_PREFIX.asset), 2, 2), mask },
    }),
  );
  expect(error).toMatchObject({ kind: "invalid", retryable: false });
  expect(posts, "the refusal is decided before the router is called").toHaveLength(1);
});

test("the images API refuses a remote reference URL before any send, where the same reference as a data URL is sent", async () => {
  // The edit route is multipart, so this host counts the sends and reads no body.
  let sends = 0;
  const providerFetch: typeof fetch = (input, init) => {
    if (new Request(input, init).method === "GET") {
      return Promise.resolve(Response.json({ object: "list", data: [] }));
    }
    sends += 1;
    return Promise.resolve(Response.json({ created: 1, data: [{ ["b64_json"]: PICTURE }] }));
  };
  await using root = await createRuntimeRoot({ providerFetch });
  const connection = await imageConnection(root, CUSTOM_OPENAI_PROVIDER_ID, "images-api");
  const image = makeSizedImageBytes(root.idSource.typeId(ID_PREFIX.asset), 2, 2);
  const { error } = await settledProviderError(() =>
    root.app.runtime.executor.generateImage({
      signal: new AbortController().signal,
      connection,
      prompt: PROMPT,
      edit: { image, references: ["https://images.example.test/orb.png"] },
    }),
  );
  expect(error).toMatchObject({ kind: "invalid", retryable: false });
  expect(sends).toBe(0);

  await root.app.runtime.executor.generateImage({ signal: new AbortController().signal, connection, prompt: PROMPT, edit: { image, references: [REFERENCE] } });
  expect(sends).toBe(1);
});

test("an image-output chat model on the router carries each edit source as an image part ahead of the prompt", async () => {
  const { posts, providerFetch } = host({
    choices: [
      { index: 0, message: { role: "assistant", content: "", images: [{ type: "image_url", ["image_url"]: { url: REFERENCE } }] }, ["finish_reason"]: "stop" },
    ],
  });
  await using root = await createRuntimeRoot({ providerFetch });
  const connection = await imageConnection(root, OPENROUTER_PROVIDER_ID, "chat-modalities");
  const image = makeSizedImageBytes(root.idSource.typeId(ID_PREFIX.asset), 2, 2);
  await root.app.runtime.executor.generateImage({ signal: new AbortController().signal, connection, prompt: PROMPT, edit: { image, references: [REFERENCE] } });
  const messages = posts[0]?.body["messages"];
  expect(messages).toMatchObject([
    {
      role: "user",
      content: [
        { type: "image_url", ["image_url"]: { url: expect.stringMatching(/^data:image\/(?:png|jpeg|webp);base64,/u) } },
        { type: "image_url", ["image_url"]: { url: REFERENCE } },
        { type: "text", text: PROMPT },
      ],
    },
  ]);
});

test("an image-output chat model records the cache a router reports only in the top-level Anthropic counts, as its chat turn does", async () => {
  const { providerFetch } = host({
    choices: [
      { index: 0, message: { role: "assistant", content: "", images: [{ type: "image_url", ["image_url"]: { url: REFERENCE } }] }, ["finish_reason"]: "stop" },
    ],
    usage: { ["prompt_tokens"]: 100, ["completion_tokens"]: 10, ["cache_read_input_tokens"]: 40, ["cache_creation_input_tokens"]: 8 },
  });
  await using root = await createRuntimeRoot({ providerFetch });
  const connection = await imageConnection(root, OPENROUTER_PROVIDER_ID, "chat-modalities");
  const result = await root.app.runtime.executor.generateImage({ signal: new AbortController().signal, connection, prompt: PROMPT });
  expect([result.usage.tokensIn, result.usage.cacheReadTokens, result.usage.cacheWriteTokens]).toEqual([100, 40, 8]);
});
