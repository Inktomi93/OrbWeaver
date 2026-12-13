// @subject packages/contracts/src/inference/builtin-providers.ts
// The built-in NanoGPT row against the live service, through the composed root. The free reads: the add dialog's list
// read, the key check, a thinker's efforts and default read from the list, and a paused model left out of it. The paid
// calls, each a fraction of a cent: a model whose list declares its samplers is sent only those, a Claude turn on a
// connection that turns caching on reads its cache on the second turn, and NanoGPT's Cohere Embed 5 and Nemotron 3.5
// Embed each embed an image. Tagged `live`, so only `E2E_LIVE=1` runs it; it skips when no NanoGPT key is set.
import type { Capability, PromptCacheSettings, Task } from "@orb/contracts/inference";
import { BUILTIN_PROVIDERS, NANOGPT_PROVIDER_ID, SHIPPED_PROMPT_CACHE, WARNING_CODE } from "@orb/contracts/inference";
import type { Resolved } from "@orb/inference";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { capabilityReadOf, resolvedFor, transcriptConnection } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { NANOGPT_DETAILED_PATH } from "#inference/catalog/readers/nanogpt.ts";
import { createRuntimeRoot } from "../roles/runtime.fixtures.ts";
import { keyFromNames, keyNamesOf, noKeyReason, resolveHost } from "./live-key.fixtures.ts";

const PROVIDER = NANOGPT_PROVIDER_ID;
const KEY_NAMES = keyNamesOf(PROVIDER);
const KEY = keyFromNames(KEY_NAMES);
const NO_KEY_REASON = noKeyReason("NanoGPT", KEY_NAMES);
// A thinker whose effort list names `none`, so it starts with thinking off, and one whose list does not, so it always thinks.
const SWITCHABLE_THINKER = "deepseek/deepseek-v4-flash-latest";
// A current, cheap chat model the live list carries; the list states its window and output cap.
const MODEL = SWITCHABLE_THINKER;
const ALWAYS_THINKER = "anthropic/claude-opus-5.5";
// Declared without Mirostat, `top_a` or `typical_p` (docs/law/nanogpt-api-surface.md, Samplers); the case is that list row, so the id stays.
const DECLARED_SAMPLER_MODEL = "mistralai/devstral-small-2505";
const CLAUDE = "anthropic/claude-haiku-5.5";
const IMAGE_EMBEDDERS = ["cohere/embed-5-fast", "nvidia/Nemotron-3.5-Embed-1B-BF16"] as const;
// A 16x16 red PNG.
const RED_SQUARE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR42mP4z8BAEmIY1TCqYfhqAACQ+f8B8u7oVwAAAABJRU5ErkJggg==";
/** The detailed chat list's URL: the built-in row's API root and the path its reader asks. */
const DETAILED_LIST = `${BUILTIN_PROVIDERS.find((row) => row.id === PROVIDER)?.baseUrl ?? ""}${NANOGPT_DETAILED_PATH}`;
// Long enough to pass Claude Haiku's cache minimum.
const CACHED_PREFIX = Array.from({ length: 600 }, (_, line) => `Rule ${line}: the lighthouse keeper logs every passing ship by name and hour.`).join("\n");
const MAX_TOKENS = 8;
const LIVE_TIMEOUT_MS = 120_000;

type LiveRoot = Awaited<ReturnType<typeof createRuntimeRoot>>;

interface Saved<T extends Task> {
  readonly connection: Resolved<T>;
  readonly capability: Capability;
}

/** A saved NanoGPT connection on `model`, its capability read in full as the add dialog reads it, resolved for `task`. */
async function savedConnection<T extends Task>(root: LiveRoot, task: T, model: string, promptCache?: PromptCacheSettings): Promise<Saved<T>> {
  const principal = await root.principalFor(root.ownerId);
  const signal = new AbortController().signal;
  const credential = await root.services.credentials.add({ principal, provider: PROVIDER, key: KEY ?? "" });
  const row = await root.services.connection.create({
    principal,
    providerId: PROVIDER,
    credentialId: credential.id,
    baseUrl: null,
    model,
    allowBackground: true,
    ...(promptCache === undefined ? {} : { promptCache }),
  });
  const { capability } = capabilityReadOf(await root.services.connection.capabilities({ reach: "full", principal, connectionId: row.id, signal }));
  const { resolved } = await root.app.runtime.resolve({ signal, principal, task, connectionId: row.id, reach: "held" });
  return { connection: resolvedFor(resolved, task), capability };
}

function liveRoot(): Promise<LiveRoot> {
  return createRuntimeRoot({ providerFetch: fetch, networkExecution: { resolver: resolveHost } });
}

test("the NanoGPT row lists stated limits, passes its key check and reads each thinker's efforts and default", {
  tags: ["live"],
  timeout: LIVE_TIMEOUT_MS,
}, async ({ skip }) => {
  if (KEY === null) {
    return skip(NO_KEY_REASON);
  }
  await using root = await liveRoot();
  const principal = await root.principalFor(root.ownerId);
  const listing = await root.services.connection.draftCatalogModels({ principal, providerId: PROVIDER, key: KEY, signal: new AbortController().signal });
  expect(listing.listed).toBe(true);
  const listed = listing.listed ? listing.models.find((model) => model.id === MODEL) : undefined;
  expect(listed?.contextLength).toBeGreaterThan(0);
  expect(listed?.maxCompletionTokens).toBeGreaterThan(0);

  const switchable = await savedConnection(root, "chat", SWITCHABLE_THINKER);
  expect(
    await root.services.connection.probe({ signal: new AbortController().signal, principal, connectionId: switchable.connection.connectionId }),
  ).toMatchObject({
    status: "ok",
  });
  expect(switchable.capability).toMatchObject({ kind: "generation", generation: { reasoning: { mode: "effort", enabled: true, defaultEnabled: false } } });
  expect(switchable.capability.kind === "generation" ? switchable.capability.generation.reasoning.effortLevels : []).not.toEqual([]);
  const { capability } = await savedConnection(root, "chat", ALWAYS_THINKER);
  expect(capability).toMatchObject({ kind: "generation", generation: { reasoning: { mode: "effort", enabled: true, mandatory: true, defaultEnabled: true } } });
});

const vendorListSchema = z.object({ data: z.array(z.looseObject({ id: z.string(), available: z.boolean().optional() })) });

// The vendor flips rows between paused and served from one read to the next, so the case reads the paused rows from the
// same list body the reader received.
test("the NanoGPT list leaves out every model its own list marks paused", { tags: ["live"], timeout: LIVE_TIMEOUT_MS }, async ({ skip }) => {
  if (KEY === null) {
    return skip(NO_KEY_REASON);
  }
  const received: Promise<unknown>[] = [];
  const providerFetch: typeof fetch = async (input, init) => {
    const response = await fetch(input, init);
    if (new Request(input, init).url === DETAILED_LIST) {
      received.push(response.clone().json());
    }
    return response;
  };
  await using root = await createRuntimeRoot({ providerFetch, networkExecution: { resolver: resolveHost } });
  const principal = await root.principalFor(root.ownerId);
  const listing = await root.services.connection.draftCatalogModels({ principal, providerId: PROVIDER, key: KEY, signal: new AbortController().signal });
  const ids = new Set(listing.listed ? listing.models.map((model) => model.id) : []);
  const [body, ...more] = await Promise.all(received);
  expect(more).toEqual([]);
  const paused = vendorListSchema
    .parse(body)
    .data.filter((row) => row.available === false)
    .map((row) => row.id);
  expect(ids.has(MODEL)).toBe(true);
  // A list with no paused row would leave this case nothing to check.
  expect(paused).not.toEqual([]);
  expect(nonEmpty(paused).filter((id) => ids.has(id))).toEqual([]);
});

test("a NanoGPT model whose list declares its samplers is sent only those, and the ones it leaves out show as dropped", {
  tags: ["live"],
  timeout: LIVE_TIMEOUT_MS,
}, async ({ skip }) => {
  if (KEY === null) {
    return skip(NO_KEY_REASON);
  }
  await using root = await liveRoot();
  const { connection } = await savedConnection(root, "chat", DECLARED_SAMPLER_MODEL);
  const turn = await root.app.runtime.executor.runChatTurn({
    connection: transcriptConnection(connection),
    signal: new AbortController().signal,
    params: { maxOutputTokens: MAX_TOKENS, minP: 0.1, topA: 0.2, typicalP: 0.5, mirostatMode: 2 },
    systemPrompt: { static: "Answer in one word.", dynamic: "" },
    history: [{ role: "user", content: [{ type: "text", text: "Say OK." }] }],
  });
  const warnings = turn.events.flatMap((event) => (event.kind === "warning" ? [event] : []));
  expect(
    warnings
      .flatMap((warning) => (warning.code === WARNING_CODE.samplingKnobDropped ? [warning.knob] : []))
      .toSorted((a, b) => String(a).localeCompare(String(b))),
  ).toEqual(["mirostatMode", "topA", "typicalP"]);
  // NanoGPT names each sampler it dropped itself; the request carried none it had to drop.
  expect(nonEmpty(warnings).filter((warning) => warning.code === WARNING_CODE.sdkUnsupportedSetting)).toEqual([]);
});

test("a Claude turn on a NanoGPT connection that turns caching on reads its cache on the second turn", { tags: ["live"], timeout: LIVE_TIMEOUT_MS }, async ({
  skip,
}) => {
  if (KEY === null) {
    return skip(NO_KEY_REASON);
  }
  await using root = await liveRoot();
  const { connection } = await savedConnection(root, "chat", CLAUDE, { ...SHIPPED_PROMPT_CACHE, enabled: true });
  const request: Parameters<LiveRoot["app"]["runtime"]["executor"]["runChatTurn"]>[0] = {
    connection: transcriptConnection(connection),
    signal: new AbortController().signal,
    params: { maxOutputTokens: MAX_TOKENS },
    systemPrompt: { static: CACHED_PREFIX, dynamic: "" },
    history: [{ role: "user", content: [{ type: "text", text: "Say OK." }] }],
  };
  const first = await root.app.runtime.executor.runChatTurn(request);
  const second = await root.app.runtime.executor.runChatTurn(request);
  // A rerun inside the cache's lifetime reads on its first turn instead of writing.
  expect((first.usage.cacheWriteTokens ?? 0) + (first.usage.cacheReadTokens ?? 0)).toBeGreaterThan(0);
  expect(second.usage.cacheReadTokens).toBeGreaterThan(0);
});

test.for(IMAGE_EMBEDDERS)("NanoGPT's %s embeds an image in its own item form", { tags: ["live"], timeout: LIVE_TIMEOUT_MS }, async (model, { skip }) => {
  if (KEY === null) {
    return skip(NO_KEY_REASON);
  }
  await using root = await liveRoot();
  const { connection, capability } = await savedConnection(root, "imageEmbed", model);
  const result = await root.app.runtime.executor.imageEmbed({ signal: new AbortController().signal, connection, input: { kind: "image", input: RED_SQUARE } });
  expect(result.vectors[0]?.length).toBe(capability.kind === "embedding" ? capability.embedding.dims : Number.NaN);
});
