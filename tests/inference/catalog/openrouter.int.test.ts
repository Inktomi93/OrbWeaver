// @subject packages/inference/src/catalog/readers/openrouter.ts
// The OpenRouter catalog is three lists. A failed embeddings or rerank list still lets the add dialog list the chat
// models, and never reaches the catalog mirror, whose stored snapshot the resolve path reads kinds from. A row one
// list carries but the schema cannot read costs that row alone, and the skip is reported on the catalog's warn line.
// The listing and a forced refresh both name the kinds a partial answer lacks.
import type { ModelKind, ModelListing } from "@orb/contracts/inference";
import { BUILTIN_PROVIDERS, DIALECT, leafAt, providerDialect, TASK_DEFS, winnerOf } from "@orb/contracts/inference";
import { createFrozenClock, nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { capabilityReadOf } from "@orb/testkit/node/helpers";
import { refusedLimitsLine, skippedRowsLine, unservedRowsLine } from "#inference/backends/wire/list-copy.ts";
import { fetchOpenRouterCatalog } from "#inference/catalog/readers/openrouter.ts";
import { mintCatalogDial } from "#inference/contract/catalog-dial.ts";
import { createRuntimeRoot, RUNTIME_KEY } from "../roles/runtime.fixtures.ts";

const CLOCK = createFrozenClock();

const OPENROUTER = BUILTIN_PROVIDERS.find((provider) => providerDialect(provider) === DIALECT.openrouter);
const CHAT_MODEL = "vendor/chat-model";
const EMBEDDING_MODEL = "vendor/embedding-model";
const RERANK_MODEL = "vendor/rerank-model";
const KIND_QUERY_KEY = "output_modalities";
const RERANK_WINDOW = 8192;
const LIST_LABEL = "OpenRouter models";

const LIST_NAMES = ["chat", "embeddings", "rerank"] as const;
type ListName = (typeof LIST_NAMES)[number];
type KindList = Exclude<ListName, "chat">;
const KIND_LISTS = ["embeddings", "rerank"] as const satisfies readonly KindList[];

const ROWS: Record<ListName, Record<string, unknown>> = {
  chat: { id: CHAT_MODEL, architecture: { ["input_modalities"]: ["text"], ["output_modalities"]: ["text"] } },
  embeddings: { id: EMBEDDING_MODEL, architecture: { ["input_modalities"]: ["text"], ["output_modalities"]: ["embeddings"] } },
  rerank: { id: RERANK_MODEL, ["context_length"]: RERANK_WINDOW, architecture: { ["input_modalities"]: ["text"], ["output_modalities"]: ["rerank"] } },
};

function openRouter(): NonNullable<typeof OPENROUTER> {
  if (OPENROUTER === undefined) {
    throw new Error("the built-in providers carry no OpenRouter row");
  }
  return OPENROUTER;
}

function listNameOf(url: URL): ListName {
  const kind = url.searchParams.get(KIND_QUERY_KEY);
  return LIST_NAMES.find((name) => name === kind) ?? "chat";
}

/** OpenRouter's keyless catalog host: each list answers its one row, except the lists in `down`, whose dial fails. */
function catalogHost(down: ReadonlySet<ListName>): typeof fetch {
  return (input, init) => {
    const list = listNameOf(new URL(new Request(input, init).url));
    if (down.has(list)) {
      return Promise.reject(new TypeError("fetch failed"));
    }
    return Promise.resolve(Response.json({ data: [ROWS[list]] }));
  };
}

/** A chat row one field past what the schema reads: the update a vendor ships without warning. */
const UNREADABLE_CHAT_ROW = { id: ["vendor/unreadable-model"] };

/** The same host with one chat row the schema cannot read beside the good one. */
function catalogHostWithUnreadableChat(): typeof fetch {
  return (input, init) => {
    const list = listNameOf(new URL(new Request(input, init).url));
    return Promise.resolve(Response.json({ data: list === "chat" ? [UNREADABLE_CHAT_ROW, ROWS.chat] : [ROWS[list]] }));
  };
}

/** The add dialog's model-list read for OpenRouter, through the production connection verb. */
async function draftList(root: ServerTestHarness): Promise<ModelListing> {
  return await root.services.connection.draftCatalogModels({
    signal: new AbortController().signal,
    principal: await root.principalFor(root.ownerId),
    providerId: openRouter().id,
  });
}

function listedIds(listing: ModelListing): readonly string[] {
  return listing.listed ? listing.models.map((model) => model.id) : [];
}

/** The built-in row's catalog host: the decoder builds its URL from it, and the scripted host never dials it. */
function openRouterBaseUrl(): string {
  const baseUrl = openRouter().baseUrl;
  if (baseUrl === undefined) {
    throw new Error("the built-in OpenRouter row carries no baseUrl");
  }
  return baseUrl;
}

test("every list answering lists all three kinds", async () => {
  await using root = await createRuntimeRoot({ providerFetch: catalogHost(new Set<ListName>()) });
  expect(listedIds(await draftList(root))).toEqual([CHAT_MODEL, EMBEDDING_MODEL, RERANK_MODEL]);
});

test("a chat row the schema cannot read is skipped and reported, and never costs the models beside it", async () => {
  const host = catalogHostWithUnreadableChat();
  await using root = await createRuntimeRoot({ providerFetch: host });
  // The add dialog lists every readable row: the unreadable one is the only casualty.
  expect(listedIds(await draftList(root))).toEqual([CHAT_MODEL, EMBEDDING_MODEL, RERANK_MODEL]);

  // The same read names the skip on the catalog's warn line: the count, and the field that could not be read.
  const warnings: string[] = [];
  await fetchOpenRouterCatalog({
    now: CLOCK.now,
    dial: mintCatalogDial(host, new AbortController().signal),
    baseUrl: openRouterBaseUrl(),
    warn: (message) => warnings.push(message),
  });
  // The line ends in the schema's own words for the field, so the case pins everything before them.
  expect(warnings).toEqual([expect.stringContaining(skippedRowsLine(LIST_LABEL, 1, 2, "row 1: id: "))]);
});

test("a chat row stating a window of zero lists with its window assumed, and the warn line names it", async () => {
  const zeroWindowRow = { id: "vendor/zero-window-model", ["context_length"]: 0 };
  const host: typeof fetch = (input, init) => {
    const list = listNameOf(new URL(new Request(input, init).url));
    return Promise.resolve(Response.json({ data: list === "chat" ? [zeroWindowRow, ROWS.chat] : [ROWS[list]] }));
  };
  await using root = await createRuntimeRoot({ providerFetch: host });
  const listing = await draftList(root);
  expect(listedIds(listing)).toEqual([zeroWindowRow.id, CHAT_MODEL, EMBEDDING_MODEL, RERANK_MODEL]);
  expect(listing.listed ? listing.models.find((model) => model.id === zeroWindowRow.id)?.contextLength : undefined).toBeNull();

  const warnings: string[] = [];
  await fetchOpenRouterCatalog({
    now: CLOCK.now,
    dial: mintCatalogDial(host, new AbortController().signal),
    baseUrl: openRouterBaseUrl(),
    warn: (message) => warnings.push(message),
  });
  expect(warnings).toEqual([refusedLimitsLine(LIST_LABEL, 1, "vendor/zero-window-model: context_length")]);
});

/** The kind of model each list apart from the chat list carries, as a listing names a missing one. */
const KIND_OF_LIST: Record<KindList, ModelKind> = { embeddings: "embedding", rerank: "rerank" };

test.for(KIND_LISTS)("the add dialog lists the chat models when only the %s list fails, and names the kind it lacks", async (failed) => {
  await using root = await createRuntimeRoot({ providerFetch: catalogHost(new Set([failed])) });
  const answered = LIST_NAMES.filter((name) => name !== failed).map((name) => ROWS[name]["id"]);
  const listing = await draftList(root);
  expect(listedIds(listing)).toEqual(answered);
  expect(listing).toMatchObject({ listed: true, missingKinds: [KIND_OF_LIST[failed]] });
});

test("a whole list names no missing kind", async () => {
  await using root = await createRuntimeRoot({ providerFetch: catalogHost(new Set<ListName>()) });
  expect(await draftList(root)).not.toHaveProperty("missingKinds");
});

test("a forced refresh says whether the catalog answered whole, in part or not at all", async () => {
  const down = new Set<ListName>();
  await using root = await createRuntimeRoot({ providerFetch: (input, init) => catalogHost(down)(input, init) });
  const refresh = (): ReturnType<ServerTestHarness["services"]["connection"]["refreshCatalog"]> =>
    root.services.connection.refreshCatalog({ providerId: openRouter().id });

  expect(await refresh()).toEqual({ state: "complete", models: LIST_NAMES.length });
  down.add("embeddings").add("rerank");
  expect(await refresh()).toMatchObject({ state: "partial", models: 1, missingKinds: [KIND_OF_LIST.embeddings, KIND_OF_LIST.rerank] });
  down.add("chat");
  expect(await refresh()).toMatchObject({ state: "failed", reason: expect.stringContaining(openRouter().label) });
});

test("a failed chat list names the provider and the failure class, never the request path or query", async () => {
  await using root = await createRuntimeRoot({ providerFetch: catalogHost(new Set<ListName>(["chat"])) });
  const listing = await draftList(root);
  expect(listing.listed).toBe(false);
  const reason = listing.listed ? "" : listing.reason;
  expect(reason).toContain(openRouter().label);
  expect(reason).not.toContain(KIND_QUERY_KEY);
  expect(reason).not.toMatch(/[?/=]/u);
});

test("a reranker whose catalog row states its window reads that window as stated", async () => {
  await using root = await createRuntimeRoot({ providerFetch: catalogHost(new Set<ListName>()) });
  const principal = await root.principalFor(root.ownerId);
  const provider = openRouter();
  expect(listedIds(await draftList(root))).toContain(RERANK_MODEL);
  const credential = await root.services.credentials.add({ principal, provider: provider.id, key: RUNTIME_KEY });
  const row = await root.services.connection.create({ principal, providerId: provider.id, credentialId: credential.id, baseUrl: null, model: RERANK_MODEL });
  const { capability, facts } = capabilityReadOf(
    await root.services.connection.capabilities({
      reach: "full",
      principal,
      connectionId: row.id,
      signal: new AbortController().signal,
    }),
  );
  expect(capability).toMatchObject({ kind: "rerank", rerank: { maxInputTokens: RERANK_WINDOW } });
  expect(facts.kind === "rerank" ? winnerOf(leafAt(facts.leaves, ["maxInputTokens"])) : undefined).toMatchObject({ source: "advertised", outcome: "stated" });
});

test("a refresh that loses the embeddings list keeps the stored catalog an embedding connection reads its kind from", async () => {
  const down = new Set<ListName>();
  await using root = await createRuntimeRoot({ providerFetch: catalogHost(down) });
  const principal = await root.principalFor(root.ownerId);
  const provider = openRouter();
  // A full catalog is fetched and stored first.
  expect(listedIds(await draftList(root))).toContain(EMBEDDING_MODEL);
  const credential = await root.services.credentials.add({ principal, provider: provider.id, key: RUNTIME_KEY });
  const row = await root.services.connection.create({
    principal,
    providerId: provider.id,
    credentialId: credential.id,
    baseUrl: null,
    model: EMBEDDING_MODEL,
  });
  // Positive control: the stored catalog makes the row an embedder.
  expect(nonEmpty(row.tasks).every((task) => TASK_DEFS[task].kind === "embedding")).toBe(true);

  down.add("embeddings");
  await root.services.connection.refreshCatalog({ providerId: provider.id });
  // The read that asked during the outage still lists the chat models.
  expect(listedIds(await draftList(root))).toEqual([CHAT_MODEL, RERANK_MODEL]);
  // The partial catalog reached neither the held copy nor the snapshot, so the row is still read as an embedder.
  const after = await root.services.connection.get({ principal, connectionId: row.id });
  expect(after.tasks).toEqual(row.tasks);
});

// Two rows of the live list (`GET /models`), cut to the fields the reader keeps: a chat model, and its `:batch`
// variant, which answers on the batch route alone, so a chat call for it answers 404.
const SERVED_CHAT_ROW = {
  id: "openai/gpt-oss-20b",
  ["canonical_slug"]: "openai/gpt-oss-20b",
  endpoints: ["/api/v1/chat/completions", "/api/v1/completions", "/api/v1/messages", "/api/v1/responses"],
  architecture: { ["input_modalities"]: ["text"], ["output_modalities"]: ["text"] },
};
const BATCH_ONLY_ROW = { ...SERVED_CHAT_ROW, id: "openai/gpt-oss-20b:batch", endpoints: ["/api/v1/batches"] };

test("a row served on no route the provider dials is left out of the list, and the warn line names it", async () => {
  const host: typeof fetch = (input, init) => {
    const list = listNameOf(new URL(new Request(input, init).url));
    return Promise.resolve(Response.json({ data: list === "chat" ? [SERVED_CHAT_ROW, BATCH_ONLY_ROW] : [ROWS[list]] }));
  };
  await using root = await createRuntimeRoot({ providerFetch: host });
  expect(listedIds(await draftList(root))).toEqual([SERVED_CHAT_ROW.id, EMBEDDING_MODEL, RERANK_MODEL]);

  const warnings: string[] = [];
  await fetchOpenRouterCatalog({
    now: CLOCK.now,
    dial: mintCatalogDial(host, new AbortController().signal),
    baseUrl: openRouterBaseUrl(),
    warn: (message) => warnings.push(message),
  });
  expect(warnings).toEqual([unservedRowsLine(LIST_LABEL, 1, "openai/gpt-oss-20b:batch")]);
});

test("a warn line names the first three rows it reports and counts the rest", async () => {
  const zeroWindowRows = ["vendor/zero-a", "vendor/zero-b", "vendor/zero-c", "vendor/zero-d", "vendor/zero-e"].map((id) => ({ id, ["context_length"]: 0 }));
  const host: typeof fetch = (input, init) => {
    const list = listNameOf(new URL(new Request(input, init).url));
    return Promise.resolve(Response.json({ data: list === "chat" ? zeroWindowRows : [ROWS[list]] }));
  };
  const warnings: string[] = [];
  await fetchOpenRouterCatalog({
    now: CLOCK.now,
    dial: mintCatalogDial(host, new AbortController().signal),
    baseUrl: openRouterBaseUrl(),
    warn: (message) => warnings.push(message),
  });
  expect(warnings).toHaveLength(1);
  const [line] = warnings;
  expect(line).toContain("5 stated limits");
  expect(line).toContain("vendor/zero-a: context_length; vendor/zero-b: context_length; vendor/zero-c: context_length (+2 more)");
  expect(line).not.toContain("vendor/zero-d");
});
