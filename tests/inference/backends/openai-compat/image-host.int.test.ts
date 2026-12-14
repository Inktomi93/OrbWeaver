// @subject packages/inference/src/backends/openai-compat/images.ts
// @subject packages/contracts/src/inference/builtin-providers.ts
// A built-in row whose service answers images on another host than chat names that host beside the row, and the image
// call goes there with the row's key. The host comes only from the built-in row's id, so a Custom connection on the
// same chat base URL, or a plugin row under the same name, keeps its own base URL.
import { CUSTOM_OPENAI_PROVIDER_ID, GENERATION_FLOOR, LITEROUTER_PROVIDER_ID, OPENROUTER_PROVIDER_ID, WARNING_CODE } from "@orb/contracts/inference";
import type { ProviderError, ProviderExecutor, Resolved } from "@orb/inference";
import { errorChainMessages, nonEmpty, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { resolvedFor } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { builtinImageBaseUrl } from "#inference/plan/providers.ts";
import { settledProviderError } from "../../conformance/runtime.fixtures.ts";
import { createRuntimeRoot, generationCapability, RUNTIME_KEY, wireConnection } from "../../roles/runtime.fixtures.ts";

const LITEROUTER_CHAT_BASE = "https://api.literouter.com/v1";
const IMAGE_MODEL = "sdxl-turbo";
const PICTURE = "aGk=";
const SIZE = { width: 512, height: 512 };

interface Seen {
  readonly url: string;
  readonly authorization: string | null;
  readonly body: Record<string, unknown> | null;
}

/** The list answers one image row; the images route answers one picture, or `refusal` with its status. */
function service(seen: Seen[], refusal?: { readonly status: number; readonly body: unknown }): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    const body = request.method === "POST" ? z.record(z.string(), z.unknown()).parse(await request.json()) : null;
    seen.push({ url: request.url, authorization: request.headers.get("authorization"), body });
    if (request.method === "GET") {
      return Response.json({ object: "list", data: [{ id: IMAGE_MODEL, ["display_name"]: "SDXL Turbo", object: "model", type: "image", variant: "base" }] });
    }
    return refusal === undefined ? Response.json({ created: 1, data: [{ ["b64_json"]: PICTURE }] }) : Response.json(refusal.body, { status: refusal.status });
  };
}

async function literouterImage(root: ServerTestHarness): Promise<Resolved<"generateImage">> {
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: LITEROUTER_PROVIDER_ID, key: RUNTIME_KEY });
  const row = await root.services.connection.create({
    principal,
    providerId: LITEROUTER_PROVIDER_ID,
    credentialId: credential.id,
    baseUrl: null,
    model: IMAGE_MODEL,
  });
  const signal = new AbortController().signal;
  await root.services.connection.capabilities({ reach: "full", principal, connectionId: row.id, signal });
  const { resolved } = await root.app.runtime.resolve({ signal, principal, task: "generateImage", connectionId: row.id, reach: "held" });
  return resolvedFor(resolved, "generateImage");
}

function generate(root: ServerTestHarness, connection: Resolved<"generateImage">): ReturnType<ProviderExecutor["generateImage"]> {
  return root.app.runtime.executor.generateImage({ signal: new AbortController().signal, connection, prompt: "a lake at dusk", size: SIZE });
}

test("a LiteRouter image goes to its image host with the row's key, in the OpenAI images shape", async () => {
  const seen: Seen[] = [];
  await using root = await createRuntimeRoot({ providerFetch: service(seen) });
  const result = await generate(root, await literouterImage(root));
  expect(result.images.map((image) => image.base64)).toEqual([PICTURE]);
  const posts = seen.filter((request) => request.body !== null);
  expect(posts).toEqual([
    {
      url: `${builtinImageBaseUrl(LITEROUTER_PROVIDER_ID)}/images/generations`,
      authorization: `Bearer ${RUNTIME_KEY}`,
      body: expect.objectContaining({ model: IMAGE_MODEL, prompt: "a lake at dusk", n: 1, size: `${SIZE.width}x${SIZE.height}` }),
    },
  ]);
  // The model list is still read from the chat host.
  expect(seen.filter((request) => request.body === null).map((request) => new URL(request.url).origin)).toEqual([new URL(LITEROUTER_CHAT_BASE).origin]);
});

// The parser's own error quotes the body's opening characters, a cut of a key that matches no spelling the scrub knows.
test("an images reply that declares JSON and opens with a key is a final failure keeping its status, with no fragment of the key down the chain", async () => {
  const key = "synthetic-long-connection-key-0123456789";
  const answered = service([]);
  const notJson: typeof fetch = async (input, init) =>
    new Request(input, init).method === "POST"
      ? new Response(`${key} is not a valid key`, { status: 200, headers: { "content-type": "application/json" } })
      : await answered(input, init);
  await using root = await createRuntimeRoot({ providerFetch: notJson });
  const { error } = await settledProviderError(async () => await generate(root, await literouterImage(root)));
  expect(error).toMatchObject({ kind: "unknown", retryable: false, apiErrorStatus: 200, message: expect.stringContaining("not JSON") });
  expect(nonEmpty(errorChainMessages(error)).filter((message) => message.includes(key.slice(0, 6)))).toEqual([]);
});

/** A reply body that sends `head`, then errors with `tear` when one is given, as a reset socket does, or ends. */
function cutBody(head: string, tear?: Error): ReadableStream<Uint8Array> {
  let sent = false;
  return new ReadableStream<Uint8Array>(
    {
      pull(controller): void {
        if (!sent) {
          sent = true;
          controller.enqueue(new TextEncoder().encode(head));
        } else if (tear === undefined) {
          controller.close();
        } else {
          controller.error(tear);
        }
      },
    },
    { highWaterMark: 0 },
  );
}

// A reply that does not declare JSON reaches the images reader unread. The vendor answered 2xx and billed the pictures, so
// a body cut off mid-read is final with its status, never a transport fault a retry would pay for again.
test("an images reply that does not declare JSON and is cut off mid-body is a final failure keeping its status", async () => {
  const reset = new TypeError("terminated", { cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }) });
  const reply = JSON.stringify({ created: 1, data: [{ ["b64_json"]: PICTURE }] });
  const answered = service([]);
  const untyped =
    (tear?: Error): typeof fetch =>
    async (input, init): Promise<Response> =>
      new Request(input, init).method === "POST"
        ? new Response(cutBody(tear === undefined ? reply : reply.slice(0, 12), tear), { status: 200, headers: { "content-type": "text/plain" } })
        : await answered(input, init);
  await using root = await createRuntimeRoot({ providerFetch: untyped(reset) });
  const { error } = await settledProviderError(async () => await generate(root, await literouterImage(root)));
  expect(error).toMatchObject({ kind: "unknown", retryable: false, apiErrorStatus: 200, message: expect.stringContaining("cut off") });

  // The control: the same untyped reply, ended on its own, is read whole.
  await using whole = await createRuntimeRoot({ providerFetch: untyped() });
  const result = await generate(whole, await literouterImage(whole));
  expect(result.images.map((image) => image.base64)).toEqual([PICTURE]);
});

test("a Custom connection on LiteRouter's chat base URL sends its image to that base URL, never the image host", async () => {
  const seen: Seen[] = [];
  await using root = await createRuntimeRoot({ providerFetch: service(seen) });
  const connection = await wireConnection(root, {
    task: "generateImage",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    model: IMAGE_MODEL,
    baseUrl: LITEROUTER_CHAT_BASE,
    key: RUNTIME_KEY,
    capability: generationCapability({ output: { ...GENERATION_FLOOR.output, modalities: ["image"] } }),
    declaredFeatures: { images: "images-api" },
  });
  await generate(root, connection);
  expect(seen.filter((request) => request.body !== null).map((request) => request.url)).toEqual([`${LITEROUTER_CHAT_BASE}/images/generations`]);
});

const RATIO = "16:9";
const SEED = 42;
const NO_CHANNEL_KEYS = ["aspect_ratio", "aspectRatio", "seed"] as const;

/** The chat-completions reply of an image-output model: the picture rides the message's `images`. */
const chatReply = (): Response =>
  Response.json({
    id: "image-reply",
    object: "chat.completion",
    created: 0,
    model: IMAGE_MODEL,
    choices: [
      {
        index: 0,
        ["finish_reason"]: "stop",
        message: { role: "assistant", content: "", images: [{ type: "image_url", ["image_url"]: { url: `data:image/png;base64,${PICTURE}` } }] },
      },
    ],
  });

const IMAGE_CAPABILITY = generationCapability({ output: { ...GENERATION_FLOOR.output, modalities: ["image"] } });

test("a ratio and a seed the images route cannot express are named with their field and value, and neither is sent", async () => {
  const seen: Seen[] = [];
  await using root = await createRuntimeRoot({ providerFetch: service(seen) });
  const connection = await literouterImage(root);
  const result = await root.app.runtime.executor.generateImage({
    signal: new AbortController().signal,
    connection,
    prompt: "a lake at dusk",
    aspectRatio: RATIO,
    seed: SEED,
  });
  expect(result.warnings).toEqual([
    { code: WARNING_CODE.imageFeatureDropped, message: expect.any(String), field: "aspectRatio", value: RATIO },
    { code: WARNING_CODE.imageFeatureDropped, message: expect.any(String), field: "seed", value: SEED },
  ]);
  const posts = seen.filter((request) => request.body !== null);
  expect(posts).toHaveLength(1);
  for (const key of NO_CHANNEL_KEYS) {
    expect(present(posts[0]).body, `the images body carries no ${key}`).not.toHaveProperty(key);
  }
});

test("OpenRouter's images route carries the ratio and seed on its own body fields and reports nothing dropped", async () => {
  const seen: Seen[] = [];
  await using root = await createRuntimeRoot({ providerFetch: service(seen) });
  const connection = await wireConnection(root, {
    task: "generateImage",
    providerId: OPENROUTER_PROVIDER_ID,
    model: IMAGE_MODEL,
    capability: IMAGE_CAPABILITY,
    declaredFeatures: { images: "images-api" },
  });
  const result = await root.app.runtime.executor.generateImage({
    signal: new AbortController().signal,
    connection,
    prompt: "a lake at dusk",
    aspectRatio: RATIO,
    seed: SEED,
  });
  expect(result.warnings).toEqual([]);
  expect(seen.filter((request) => request.body !== null).map((request) => request.body)).toEqual([
    expect.objectContaining({ prompt: "a lake at dusk", ["aspect_ratio"]: RATIO, seed: SEED }),
  ]);
});

test("an OpenRouter chat-completions image wire carries the ratio in image_config and the seed, and a compatible one carries the seed and no ratio", async () => {
  const seen: Seen[] = [];
  await using root = await createRuntimeRoot({
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      seen.push({ url: request.url, authorization: null, body: z.record(z.string(), z.unknown()).parse(await request.json()) });
      return chatReply();
    },
  });
  const ask = async (providerId: string): Promise<Awaited<ReturnType<typeof root.app.runtime.executor.generateImage>>> =>
    await root.app.runtime.executor.generateImage({
      signal: new AbortController().signal,
      connection: await wireConnection(root, {
        task: "generateImage",
        providerId,
        model: IMAGE_MODEL,
        capability: IMAGE_CAPABILITY,
        declaredFeatures: { images: "chat-modalities" },
      }),
      prompt: "a lake at dusk",
      aspectRatio: RATIO,
      seed: SEED,
    });

  const openRouter = await ask(OPENROUTER_PROVIDER_ID);
  expect(openRouter.warnings).toEqual([]);
  expect(seen[0]?.body).toMatchObject({ ["image_config"]: { ["aspect_ratio"]: RATIO }, seed: SEED });

  // A compatible server's chat reply carries no picture this scripted endpoint spells, so the turn ends refused; what
  // matters here is the body it sent.
  await settledProviderError(() => ask(CUSTOM_OPENAI_PROVIDER_ID));
  const compatible = present(seen[1]).body;
  expect(compatible).toMatchObject({ seed: SEED });
  expect(compatible).not.toHaveProperty("image_config");
  expect(JSON.stringify(compatible)).not.toContain("aspect");
});

test("only a bare built-in id names an image host, so a plugin row under the LiteRouter name has none", () => {
  expect({
    builtin: builtinImageBaseUrl(LITEROUTER_PROVIDER_ID),
    plugin: builtinImageBaseUrl("plugin:router/literouter"),
    custom: builtinImageBaseUrl(CUSTOM_OPENAI_PROVIDER_ID),
  }).toEqual({
    builtin: "https://image.literouter.com/v1",
    plugin: undefined,
    custom: undefined,
  });
});

test("an image refusal reads in the service's words with the key scrubbed", async () => {
  const seen: Seen[] = [];
  const refusal = { status: 400, body: { error: { message: `size not allowed for key ${RUNTIME_KEY}`, type: "invalid_request_error" } } };
  await using root = await createRuntimeRoot({ providerFetch: service(seen, refusal) });
  const connection = await literouterImage(root);
  const settled = await settledProviderError(() => generate(root, connection));
  const error: ProviderError = present(settled.error);
  expect({ kind: error.kind, named: error.message.includes("size not allowed") }).toEqual({ kind: "invalid", named: true });
  expect(error.message).not.toContain(RUNTIME_KEY);
});
