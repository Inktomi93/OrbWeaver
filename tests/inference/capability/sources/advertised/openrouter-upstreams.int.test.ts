// @subject packages/inference/src/capability/sources/advertised/openrouter.ts
// The advertised tier over OpenRouter's per-upstream list, read through the real catalog and upstream readers from
// recorded answers. A fact the router does not route on folds to what every upstream states; tools, structured output
// and the output cap keep the model row's union, because the router sends a request that uses them only where they are
// taken. The facts the provider list decided are stated apart, under a cite naming that list for this model; with no
// list read the model row's union stands with no such cite.
import type { ModelCatalogEntry } from "@orb/contracts/inference";
import { createControlledTimers, createFrozenClock } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { advertisedFromOpenRouter } from "#inference/capability/sources/advertised/openrouter.ts";
import { fetchOpenRouterCatalog, fetchOpenRouterUpstreams } from "#inference/catalog/readers/openrouter.ts";
import { mintCatalogDial } from "#inference/contract/catalog-dial.ts";
import type { RecordedModel } from "../../../catalog/openrouter-upstreams.fixtures.ts";
import {
  DEEPSEEK_V3_2,
  ERGO_1_0,
  MIMO_V2_6_FLASH,
  MYTHOS_5,
  OPUS_5,
  QWEN_3_8,
  routerHost,
  SONNET_5_5,
} from "../../../catalog/openrouter-upstreams.fixtures.ts";

const CLOCK = createFrozenClock();

const BASE_URL = "https://router.test/api/v1";

type GenerationStatement = Extract<ReturnType<typeof advertisedFromOpenRouter>, { readonly kind: "generation" }>;

/** The model's catalog entry as the router lists it, with its upstream list read when `withUpstreams`. */
async function entryOf(model: RecordedModel, withUpstreams: boolean): Promise<ModelCatalogEntry> {
  const warnings: string[] = [];
  const args = {
    dial: mintCatalogDial(routerHost([model]).fetch, new AbortController().signal),
    baseUrl: BASE_URL,
    warn: (line: string): number => warnings.push(line),
    scheduleTimeout: createControlledTimers(createFrozenClock()).timeout,
    now: CLOCK.now,
  };
  const catalog = await fetchOpenRouterCatalog(args);
  if (!("complete" in catalog) || catalog.complete[0] === undefined) {
    throw new Error("the recorded catalog did not list the model");
  }
  const [entry] = catalog.complete;
  expect(warnings).toEqual([]);
  return withUpstreams ? { ...entry, upstreams: await fetchOpenRouterUpstreams(args, entry.id) } : entry;
}

/** The advertised statement's own patch, the facts the provider list decided, that list's cite, and the URL the
 *  production reader read the list from. */
interface ReadStatement {
  readonly base: GenerationStatement["patch"];
  readonly decided: GenerationStatement["patch"] | undefined;
  readonly cite: string | undefined;
  readonly listUrl: string | undefined;
}

async function generationPatchOf(model: RecordedModel, withUpstreams: boolean): Promise<ReadStatement> {
  const entry = await entryOf(model, withUpstreams);
  const statement = advertisedFromOpenRouter(entry);
  if (statement.kind !== "generation") {
    throw new Error(`expected a generation statement, got ${statement.kind}`);
  }
  return { base: statement.patch, decided: statement.cited?.patch, cite: statement.cited?.cite.cite, listUrl: entry.upstreams?.url };
}

test("Sonnet 5.5: every upstream refuses a forced tool choice, so the forced forms are stated refused and none is not", async () => {
  const { decided } = await generationPatchOf(SONNET_5_5, true);
  expect(decided?.tools).toEqual({ parallel: false, requiredChoice: false, namedChoice: false });
});

test("Opus 5: Bedrock lists no structured outputs, and the schema carrier stays, because the router routes it to the upstreams that take it", async () => {
  const { base, decided, cite, listUrl } = await generationPatchOf(OPUS_5, true);
  expect(base.output?.structured).toEqual(["schema"]);
  // The control: the upstream list was read, and every upstream takes every choice form, so none is refused. The cite
  // names the list at the URL it was read from, resolved for this model.
  expect(listUrl).toContain(OPUS_5.row.id);
  expect(cite).toContain(listUrl);
  expect(decided?.tools).toEqual({ parallel: false });
  // The cite sits on the leaves the list decided alone: the row's own facts carry none of them.
  expect(Object.keys(decided ?? {}).toSorted()).toEqual(["sampling", "tools", "turns"]);
  expect(base).not.toHaveProperty("sampling");
  expect(base).not.toHaveProperty("tools");
});

test("DeepSeek V3.2: a sampler knob not every upstream takes is not advertised", async () => {
  const { decided } = await generationPatchOf(DEEPSEEK_V3_2, true);
  expect(Object.keys(decided?.sampling ?? {}).toSorted()).toEqual(["temperature", "topP"]);
  // Every upstream states implicit caching, so the route states it.
  expect(decided?.turns).toEqual({ providerImplicitPromptCache: true });
});

test("Qwen 3.8: one upstream refusing every choice form and stating no implicit caching is enough to state each refused", async () => {
  const { decided } = await generationPatchOf(QWEN_3_8, true);
  expect(decided?.tools).toEqual({ parallel: false, requiredChoice: false, namedChoice: false, noneChoice: false });
  expect(decided?.turns).toEqual({ providerImplicitPromptCache: false });
});

test("MiMo V2.6 Flash: one upstream listing the parallel switch does not vouch for the rest", async () => {
  const { decided } = await generationPatchOf(MIMO_V2_6_FLASH, true);
  expect(decided?.tools).toEqual({ parallel: false, requiredChoice: false, namedChoice: false, noneChoice: false });
  expect(decided?.turns).toEqual({ providerImplicitPromptCache: true });
});

test("Ergo 1.0: an upstream that takes no tools refuses no choice form, because a tool request never reaches it", async () => {
  const { decided } = await generationPatchOf(ERGO_1_0, true);
  expect(decided?.tools).toEqual({ parallel: false });
});

// The cases below are constructed, not recorded: the DeepSeek row over upstream lists in shapes the list can answer and
// no recorded model shows.

/** The DeepSeek row, its parameters replaced when `parameters` is given, over `endpoints`. */
function constructed(endpoints: readonly Readonly<Record<string, unknown>>[], parameters?: readonly string[]): RecordedModel {
  return { row: parameters === undefined ? DEEPSEEK_V3_2.row : { ...DEEPSEEK_V3_2.row, ["supported_parameters"]: parameters }, endpoints };
}

test("upstreams that share no sampler knob state none, never the cold-row baseline, and all taking the parallel switch is stated", async () => {
  const parallel = ["tools", "tool_choice", "parallel_tool_calls"];
  const { decided } = await generationPatchOf(
    constructed([{ ["supported_parameters"]: ["temperature", ...parallel] }, { ["supported_parameters"]: ["top_k", ...parallel] }]),
    true,
  );
  expect(decided?.sampling).toEqual({});
  expect(decided?.tools).toEqual({ parallel: true });
});

test("a row that lists tools where no upstream does vouches for no parallel switch", async () => {
  const { decided } = await generationPatchOf(constructed([{ ["supported_parameters"]: ["temperature"] }]), true);
  expect(decided?.tools).toEqual({ parallel: false });
});

test("a row that lists no tools states none, the upstream list decides no tool cell, and caching one upstream leaves unstated is not stated", async () => {
  const { base, decided, cite, listUrl } = await generationPatchOf(
    constructed(
      [
        { ["supported_parameters"]: ["temperature"], ["supports_implicit_caching"]: true },
        { ["supported_parameters"]: ["temperature"], ["supports_tool_choice"]: { required: true, function: true, none: true } },
      ],
      ["temperature"],
    ),
    true,
  );
  // The control: the upstream list was read, and its cite stands on what it decided.
  expect(listUrl).toBeDefined();
  expect(cite).toContain(listUrl);
  expect(decided).toHaveProperty("sampling");
  expect(decided).not.toHaveProperty("tools");
  // The row names parameters and not `tools`, so the router routes no tool request for it.
  expect(base).toHaveProperty("tools", null);
  expect(decided).not.toHaveProperty("turns");
});

test("Mythos 5: a list that names no provider leaves the model's own knobs, cited to that list on the knobs alone", async () => {
  const { base, decided, cite, listUrl } = await generationPatchOf(MYTHOS_5, true);
  expect(decided).toEqual({ sampling: { stop: true } });
  expect(listUrl).toContain(MYTHOS_5.row.id);
  expect(cite).toContain(listUrl);
  // The list decides no tool fact, so the row's own tool cell stands.
  expect(base.tools).toEqual({ parallel: false });
});

test("with no upstream list the model row's knobs stand on its own patch, with no provider-list cite", async () => {
  const { base, decided } = await generationPatchOf(DEEPSEEK_V3_2, false);
  expect(base.sampling).toMatchObject({ topK: expect.any(Object), minP: expect.any(Object), seed: true, stop: true });
  expect(base.turns).toBeUndefined();
  expect(decided).toBeUndefined();
});
