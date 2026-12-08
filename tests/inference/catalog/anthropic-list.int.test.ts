// @subject packages/inference/src/catalog/readers/anthropic.ts
// The direct Anthropic row reads its model facts from the Models API: an id no curated row names resolves the window,
// output ceiling and thinking its listed row states, and the list's retirement date reaches the model's list row. A
// curated mode the listed types also spell stands, because the list cannot tell an always-on dial from one off until asked.
// Model ids: claude-opus-4-6 is the generation whose listed thinking types the case reads, and claude-opus-4-5-20251101 is the listed deprecation; both stay beside the current ids.
import type { Capability, GenerationCapability } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { capabilityReadOf } from "@orb/testkit/node/helpers";
import { namedItems, refusedLimitsLine, skippedRowsLine } from "#inference/backends/wire/list-copy.ts";
import { createRuntimeRoot, RUNTIME_KEY } from "../roles/runtime.fixtures.ts";
import { anthropicModelsPage, RECORDED_ANTHROPIC_ROWS } from "./anthropic-models.fixtures.ts";

const ANTHROPIC = "anthropic";
/** A Claude id no curated row names beyond the family row, listed with the recorded Haiku 5.5 row's facts. */
const UNCURATED_MODEL = "claude-sable-6";

const PAGE = anthropicModelsPage([
  ...Object.values(RECORDED_ANTHROPIC_ROWS),
  { ...RECORDED_ANTHROPIC_ROWS["claude-haiku-5-5"], id: UNCURATED_MODEL, ["display_name"]: "Claude Sable 6" },
]);

/** The Anthropic host: the model list answers the recorded page; any other request is not this case's. */
function anthropicHost(): typeof fetch {
  return (input, init) => {
    const url = new URL(new Request(input, init).url);
    return url.pathname === "/v1/models" ? Promise.resolve(Response.json(PAGE)) : Promise.reject(new Error(`unscripted request: ${url.pathname}`));
  };
}

const OFFLINE = { providerFetch: (): Promise<Response> => Promise.reject(new Error("the list does not answer")) };

function generation(capability: Capability): GenerationCapability {
  if (capability.kind !== "generation") {
    throw new Error(`the connection resolved as ${capability.kind}`);
  }
  return capability.generation;
}

async function saved(root: ServerTestHarness, model: string): Promise<{ readonly capability: GenerationCapability }> {
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: ANTHROPIC, key: RUNTIME_KEY });
  const row = await root.services.connection.create({ principal, providerId: ANTHROPIC, credentialId: credential.id, baseUrl: null, model });
  const view = capabilityReadOf(
    await root.services.connection.capabilities({ reach: "full", principal, connectionId: row.id, signal: new AbortController().signal }),
  );
  return { capability: generation(view.capability) };
}

test("an id no curated row names resolves its window, output ceiling and thinking from the listed row", async () => {
  await using root = await createRuntimeRoot({ providerFetch: anthropicHost() });
  const { capability } = await saved(root, UNCURATED_MODEL);
  expect({ window: capability.context.window, output: capability.output.maxTokens.max, input: capability.input }).toEqual({
    window: 1_000_000,
    output: 128_000,
    input: ["text", "image", "file"],
  });
  expect(capability.reasoning).toMatchObject({ mode: "adaptive", enabled: true, mandatory: false, effortLevels: ["low", "medium", "high", "xhigh", "max"] });
});

test("control: with no list the same id keeps the family's limits and no thinking", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const { capability } = await saved(root, UNCURATED_MODEL);
  expect({ window: capability.context.window, output: capability.output.maxTokens.max, mode: capability.reasoning.mode }).toEqual({
    window: 200_000,
    output: 64_000,
    mode: "none",
  });
});

test("a curated mode the listed types spell stands, and the list's efforts and off spelling apply", async () => {
  await using root = await createRuntimeRoot({ providerFetch: anthropicHost() });
  // Opus 4.6 lists `enabled`, `adaptive` and `disabled`: its curated off-until-asked mode is one `adaptive` spells.
  expect((await saved(root, "claude-opus-4-6")).capability.reasoning).toMatchObject({
    mode: "adaptive",
    defaultEnabled: false,
    mandatory: false,
    effortLevels: ["low", "medium", "high", "max"],
  });
  // Sonnet 5.5 lists `between_tools` as its only off spelling.
  expect((await saved(root, "claude-sonnet-5-5")).capability.reasoning).toMatchObject({ mode: "adaptive", mandatory: false, offMode: "between-tools" });
});

test("the list carries the row's own headers, as chat does, so an org key reaches its workspace", async () => {
  const headers = { ["anthropic-workspace-id"]: "wrkspc_lane" };
  const seen: Headers[] = [];
  const host: typeof fetch = (input, init) => {
    seen.push(new Request(input, init).headers);
    return anthropicHost()(input, init);
  };
  await using root = await createRuntimeRoot({ providerFetch: host });
  const principal = await root.principalFor(root.ownerId);
  const signal = new AbortController().signal;
  const listing = await root.services.connection.draftCatalogModels({ principal, providerId: ANTHROPIC, key: RUNTIME_KEY, headers, signal });
  expect(listing.listed).toBe(true);
  // A saved row's model list and key check read the same headers.
  const credential = await root.services.credentials.add({ principal, provider: ANTHROPIC, key: RUNTIME_KEY });
  const row = await root.services.connection.create({
    principal,
    providerId: ANTHROPIC,
    credentialId: credential.id,
    baseUrl: null,
    model: "claude-haiku-5-5",
    transport: { headers },
  });
  expect((await root.services.connection.catalogModels({ principal, connectionId: row.id, signal })).listed).toBe(true);
  expect(seen.length).toBeGreaterThan(1);
  expect(seen.map((sent) => [sent.get("anthropic-workspace-id"), sent.get("anthropic-version")])).toEqual(seen.map(() => ["wrkspc_lane", "2023-06-01"]));
});

test("the listed retirement reaches the model's list row and the add dialog's list", async () => {
  const deprecated = "claude-opus-4-5-20251101";
  await using root = await createRuntimeRoot({ providerFetch: anthropicHost() });
  await saved(root, deprecated);
  await saved(root, "claude-haiku-5-5");
  const principal = await root.principalFor(root.ownerId);
  const rows = await root.services.connection.list({ principal });
  expect(Object.fromEntries(rows.map((view) => [view.model, view.retirement]))).toEqual({
    [deprecated]: { date: "2027-01-22" },
    ["claude-haiku-5-5"]: undefined,
  });
  const listing = await root.services.connection.draftCatalogModels({
    principal,
    providerId: ANTHROPIC,
    key: RUNTIME_KEY,
    signal: new AbortController().signal,
  });
  expect(listing.listed ? listing.models.find((model) => model.id === deprecated) : listing).toMatchObject({
    contextLength: 200_000,
    maxCompletionTokens: 64_000,
    retirement: { date: "2027-01-22" },
  });
});

/** A host whose list holds the recorded rows on a first page and the uncurated model on a second, reached by the first
 *  page's `last_id`; the page a request names is recorded. */
function pagedHost(requested: URL[]): typeof fetch {
  const first = RECORDED_ANTHROPIC_ROWS["claude-haiku-5-5"];
  return (input, init) => {
    const url = new URL(new Request(input, init).url);
    requested.push(url);
    if (url.pathname !== "/v1/models") {
      return Promise.reject(new Error(`unscripted request: ${url.pathname}`));
    }
    if (url.searchParams.get("after_id") === first.id) {
      const second = { ...first, id: UNCURATED_MODEL, ["display_name"]: "Claude Sable 6" };
      return Promise.resolve(Response.json({ data: [second], ["has_more"]: false, ["first_id"]: UNCURATED_MODEL, ["last_id"]: UNCURATED_MODEL }));
    }
    return Promise.resolve(Response.json({ data: [first], ["has_more"]: true, ["first_id"]: first.id, ["last_id"]: first.id }));
  };
}

test("a model list longer than one page is read through its `has_more` and `last_id`, so a later page's model resolves its listed facts", async () => {
  const requested: URL[] = [];
  await using root = await createRuntimeRoot({ providerFetch: pagedHost(requested) });
  const { capability } = await saved(root, UNCURATED_MODEL);
  expect({ window: capability.context.window, output: capability.output.maxTokens.max }).toEqual({ window: 1_000_000, output: 128_000 });
  // The reader asks for the widest page the API allows, and follows the cursor once.
  expect(requested.map((url) => [url.searchParams.get("limit"), url.searchParams.get("after_id")])).toContainEqual(["1000", "claude-haiku-5-5"]);
});

test("a list that names the same next page twice is refused, not followed forever", async () => {
  const stuck: typeof fetch = (input, init) => {
    const url = new URL(new Request(input, init).url);
    return url.pathname === "/v1/models"
      ? Promise.resolve(Response.json({ data: [RECORDED_ANTHROPIC_ROWS["claude-haiku-5-5"]], ["has_more"]: true, ["last_id"]: "claude-haiku-5-5" }))
      : Promise.reject(new Error(`unscripted request: ${url.pathname}`));
  };
  await using root = await createRuntimeRoot({ providerFetch: stuck });
  const listing = await root.services.connection.draftCatalogModels({
    principal: await root.principalFor(root.ownerId),
    providerId: ANTHROPIC,
    key: RUNTIME_KEY,
    signal: new AbortController().signal,
  });
  expect(listing).toMatchObject({ listed: false, reason: expect.stringContaining("repeated") });
});

/** The draft list `listed` over a page that is these rows, and what the catalog's warn line said. */
async function draftListOver(
  rows: readonly unknown[],
): Promise<{ readonly listing: Awaited<ReturnType<ServerTestHarness["services"]["connection"]["draftCatalogModels"]>>; readonly log: string }> {
  const host: typeof fetch = (input, init) =>
    new URL(new Request(input, init).url).pathname === "/v1/models"
      ? Promise.resolve(Response.json(anthropicModelsPage(rows)))
      : Promise.reject(new Error("unscripted request"));
  await using root = await createRuntimeRoot({ providerFetch: host, logLevel: "warn" });
  const listing = await root.services.connection.draftCatalogModels({
    principal: await root.principalFor(root.ownerId),
    providerId: ANTHROPIC,
    key: RUNTIME_KEY,
    signal: new AbortController().signal,
  });
  return { listing, log: root.observability.logLines(LOG_SCAN_LIMIT).join("\n") };
}

const GOOD_ROW = RECORDED_ANTHROPIC_ROWS["claude-haiku-5-5"];
const LOG_SCAN_LIMIT = 200;
const LIST_LABEL = "Anthropic models";

test("an output cap above its own window lists the row without the cap and is named on the warn line, and the row beside it keeps its cap", async () => {
  const overCap = { ...GOOD_ROW, id: "claude-over-cap", ["max_input_tokens"]: 200_000, ["max_tokens"]: 300_000 };
  const { listing, log } = await draftListOver([GOOD_ROW, overCap]);
  expect(listing.listed ? listing.models.map((model) => [model.id, model.contextLength, model.maxCompletionTokens]) : listing).toEqual([
    [GOOD_ROW.id, 1_000_000, 128_000],
    ["claude-over-cap", 200_000, null],
  ]);
  expect(log).toContain(refusedLimitsLine(LIST_LABEL, 1, "claude-over-cap: max_tokens"));
});

test("a limit that is not a positive whole number is named beside an over-window cap, each once", async () => {
  const zeroWindow = { ...GOOD_ROW, id: "claude-zero-window", ["max_input_tokens"]: 0 };
  const overCap = { ...GOOD_ROW, id: "claude-over-cap", ["max_input_tokens"]: 200_000, ["max_tokens"]: 300_000 };
  const { log } = await draftListOver([GOOD_ROW, zeroWindow, overCap]);
  expect(log).toContain(refusedLimitsLine(LIST_LABEL, 2, namedItems(["claude-zero-window: max_input_tokens", "claude-over-cap: max_tokens"])));
});

test("a row that states no capabilities lists with its window and no input words, and a row the schema cannot read is skipped and named", async () => {
  const { capabilities: _capabilities, ...bare } = { ...GOOD_ROW, id: "claude-bare" };
  const unreadable = { id: 7 };
  const { listing, log } = await draftListOver([GOOD_ROW, bare, unreadable]);
  expect(listing.listed ? listing.models.map((model) => [model.id, model.contextLength, model.inputModalities]) : listing).toEqual([
    [GOOD_ROW.id, 1_000_000, ["text", "image", "file"]],
    ["claude-bare", 1_000_000, []],
  ]);
  expect(log).toContain(skippedRowsLine(LIST_LABEL, 1, 3, "row 3: id: Invalid input: expected string, received number"));
});
