// @subject packages/contracts/src/inference/builtin-providers.ts
// The built-in LiteRouter row against the live service, through the composed root: the add dialog's list read and one
// chat turn that ends with usage. Tagged `live`, so only `E2E_LIVE=1` runs it, and it skips with no
// `LITEROUTER_PROBE_KEY`. It spends a few hundredths of a cent on the cheapest listed model.
import { lookup } from "node:dns/promises";
import { expect, test } from "@orb/testkit/node";
import { operatorKey, readMainEnv } from "@orb/tooling/floor/process/operator-keys";
import { createRuntimeRoot, generationCapability, wireConnection } from "../roles/runtime.fixtures.ts";

// The operator's key, read through the one reader that never prints a value: the process env wins over the main
// checkout's env file, so this suite runs from a worktree whose own env file does not exist.
const KEY = operatorKey("LITEROUTER_PROBE_KEY", readMainEnv());
const PROVIDER = "literouter";
// The cheapest chat model the live list carried, with tools and no reasoning.
const MODEL = "ministral-3b-2512";
const MAX_TOKENS = 16;
const LIVE_TIMEOUT_MS = 60_000;

async function resolveHost(hostname: string): Promise<string[]> {
  return (await lookup(hostname, { all: true })).map((entry) => entry.address);
}

test.skipIf(KEY === null)(
  "the LiteRouter row lists chat models and runs one turn that ends with usage",
  { tags: ["live"], timeout: LIVE_TIMEOUT_MS },
  async () => {
    const key = KEY ?? "";
    await using root = await createRuntimeRoot({ providerFetch: fetch, networkExecution: { resolver: resolveHost } });
    const listing = await root.services.connection.draftCatalogModels({
      principal: await root.principalFor(root.ownerId),
      providerId: PROVIDER,
      key,
      signal: new AbortController().signal,
    });
    expect(listing.listed).toBe(true);
    const listed = listing.listed ? listing.models.find((model) => model.id === MODEL) : undefined;
    expect(listed).toMatchObject({ id: MODEL });
    expect(listed?.maxCompletionTokens).toBeGreaterThan(0);

    const connection = await wireConnection(root, {
      task: "chat",
      providerId: PROVIDER,
      model: MODEL,
      key,
      capability: generationCapability({ reasoning: { mode: "none", enabled: false } }),
    });
    const turn = await root.app.runtime.executor.runChatTurn({
      api: "chat-completions",
      connection,
      signal: new AbortController().signal,
      params: { maxOutputTokens: MAX_TOKENS },
      systemPrompt: { static: "Answer in two words.", dynamic: "" },
      history: [{ role: "user", content: [{ type: "text", text: "Say hi." }] }],
    });
    // LiteRouter reports NO usage on a streamed reply. Its Streaming page shows the raw SSE frames (delta chunks, then
    // `[DONE]`) and names no usage frame; its Making Requests page documents the usage object on the buffered reply only;
    // and `stream_options`/`include_usage` appear nowhere in its docs — the chat route accepts any field silently, so
    // asking is not an error and simply buys nothing. A probe confirmed the same: 200, finish chunk with no `usage`. So a
    // null total here is the vendor's own answer, and the surface labels it by `costProvenance`, which stays
    // "unrecorded" rather than inventing a number.
    expect(turn.reply.length).toBeGreaterThan(0);
    expect(turn.usage.tokensIn).toBeNull();
    expect(turn.usage.tokensOut).toBeNull();
    expect(turn.usage.costProvenance).toBe("unrecorded");
  },
);

// The list's image models answer on the row's image host; the cheapest listed one, at the smallest size it documents.
const IMAGE_MODEL = "dreamshaper-xl";
const IMAGE_SIZE = { width: 512, height: 512 };

test.skipIf(KEY === null)(
  "the LiteRouter row lists its image models and makes one image on the image host",
  { tags: ["live"], timeout: LIVE_TIMEOUT_MS },
  async () => {
    const key = KEY ?? "";
    await using root = await createRuntimeRoot({ providerFetch: fetch, networkExecution: { resolver: resolveHost } });
    const principal = await root.principalFor(root.ownerId);
    const signal = new AbortController().signal;
    const listing = await root.services.connection.draftCatalogModels({ principal, providerId: PROVIDER, key, signal });
    expect(listing.listed ? listing.models.find((model) => model.id === IMAGE_MODEL) : undefined).toMatchObject({ outputModalities: ["image"] });

    const credential = await root.services.credentials.add({ principal, provider: PROVIDER, key });
    const row = await root.services.connection.create({ principal, providerId: PROVIDER, credentialId: credential.id, baseUrl: null, model: IMAGE_MODEL });
    await root.services.connection.capabilities({ principal, connectionId: row.id, signal });
    const { resolved } = await root.app.runtime.resolve({ signal, principal, task: "generateImage", connectionId: row.id, cachedFacts: true });
    const result = await root.app.runtime.executor.generateImage({
      signal,
      connection: { ...resolved, task: "generateImage" },
      prompt: "a small red circle",
      size: IMAGE_SIZE,
    });
    expect(result.images).toHaveLength(1);
    expect(result.images[0]?.base64?.length).toBeGreaterThan(0);
  },
);
