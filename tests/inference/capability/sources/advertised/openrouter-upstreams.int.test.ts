// @subject packages/inference/src/capability/sources/advertised/openrouter.ts
// The advertised tier over OpenRouter's per-upstream list, read through the real catalog and upstream readers from
// recorded answers. A fact the router does not route on folds to what every upstream states; tools, structured output
// and the output cap keep the model row's union, because the router sends a request that uses them only where they are
// taken. With no upstream list the model row's union stands, and the statement's cite says which list it read.
import type { ModelCatalogEntry } from "@orb/contracts/inference";
import { createControlledTimers, createFrozenClock } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { advertisedFromOpenRouter } from "#inference/capability/sources/advertised/openrouter.ts";
import { fetchOpenRouterCatalog, fetchOpenRouterUpstreams } from "#inference/catalog/openrouter.ts";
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

const BASE_URL = "https://router.test/api/v1";

type GenerationStatement = Extract<ReturnType<typeof advertisedFromOpenRouter>, { readonly kind: "generation" }>;

/** The model's catalog entry as the router lists it, with its upstream list read when `withUpstreams`. */
async function entryOf(model: RecordedModel, withUpstreams: boolean): Promise<ModelCatalogEntry> {
  const warnings: string[] = [];
  const args = {
    fetch: routerHost([model]).fetch,
    baseUrl: BASE_URL,
    signal: new AbortController().signal,
    warn: (line: string): number => warnings.push(line),
    scheduleTimeout: createControlledTimers(createFrozenClock()).timeout,
  };
  const catalog = await fetchOpenRouterCatalog(args);
  if (!("complete" in catalog) || catalog.complete[0] === undefined) {
    throw new Error("the recorded catalog did not list the model");
  }
  const [entry] = catalog.complete;
  expect(warnings).toEqual([]);
  return withUpstreams ? { ...entry, upstreams: await fetchOpenRouterUpstreams(args, entry.id) } : entry;
}

async function generationPatchOf(model: RecordedModel, withUpstreams: boolean): Promise<GenerationStatement> {
  const statement = advertisedFromOpenRouter(await entryOf(model, withUpstreams));
  if (statement.kind !== "generation") {
    throw new Error(`expected a generation statement, got ${statement.kind}`);
  }
  return statement;
}

test("Sonnet 5.5: every upstream refuses a forced tool choice, so the forced forms are stated refused and none is not", async () => {
  const { patch } = await generationPatchOf(SONNET_5_5, true);
  expect(patch.tools).toEqual({ parallel: false, requiredChoice: false, namedChoice: false });
});

test("Opus 5: Bedrock lists no structured outputs, and the schema carrier stays, because the router routes it to the upstreams that take it", async () => {
  const { patch, cite } = await generationPatchOf(OPUS_5, true);
  expect(patch.output?.structured).toEqual(["schema"]);
  // The control: the upstream list was read, and every upstream takes every choice form, so none is refused.
  expect(cite?.cite).toMatch(/\/endpoints: /u);
  expect(patch.tools).toEqual({ parallel: false });
});

test("DeepSeek V3.2: a sampler knob not every upstream takes is not advertised", async () => {
  const { patch } = await generationPatchOf(DEEPSEEK_V3_2, true);
  expect(Object.keys(patch.sampling ?? {}).toSorted()).toEqual(["temperature", "topP"]);
  // Every upstream states implicit caching, so the route states it.
  expect(patch.turns).toEqual({ providerImplicitPromptCache: true });
});

test("Qwen 3.8: one upstream refusing every choice form and stating no implicit caching is enough to state each refused", async () => {
  const { patch } = await generationPatchOf(QWEN_3_8, true);
  expect(patch.tools).toEqual({ parallel: false, requiredChoice: false, namedChoice: false, noneChoice: false });
  expect(patch.turns).toEqual({ providerImplicitPromptCache: false });
});

test("MiMo V2.6 Flash: one upstream listing the parallel switch does not vouch for the rest", async () => {
  const { patch } = await generationPatchOf(MIMO_V2_6_FLASH, true);
  expect(patch.tools).toEqual({ parallel: false, requiredChoice: false, namedChoice: false, noneChoice: false });
  expect(patch.turns).toEqual({ providerImplicitPromptCache: true });
});

test("Ergo 1.0: an upstream that takes no tools refuses no choice form, because a tool request never reaches it", async () => {
  const { patch } = await generationPatchOf(ERGO_1_0, true);
  expect(patch.tools).toEqual({ parallel: false });
});

// The cases below are constructed, not recorded: the DeepSeek row over upstream lists in shapes the list can answer and
// no recorded model shows.

/** The DeepSeek row, its parameters replaced when `parameters` is given, over `endpoints`. */
function constructed(endpoints: readonly Readonly<Record<string, unknown>>[], parameters?: readonly string[]): RecordedModel {
  return { row: parameters === undefined ? DEEPSEEK_V3_2.row : { ...DEEPSEEK_V3_2.row, ["supported_parameters"]: parameters }, endpoints };
}

test("upstreams that share no sampler knob state none, never the cold-row baseline, and all taking the parallel switch is stated", async () => {
  const parallel = ["tools", "tool_choice", "parallel_tool_calls"];
  const { patch } = await generationPatchOf(
    constructed([{ ["supported_parameters"]: ["temperature", ...parallel] }, { ["supported_parameters"]: ["top_k", ...parallel] }]),
    true,
  );
  expect(patch.sampling).toEqual({});
  expect(patch.tools).toEqual({ parallel: true });
});

test("a row that lists tools where no upstream does vouches for no parallel switch", async () => {
  const { patch } = await generationPatchOf(constructed([{ ["supported_parameters"]: ["temperature"] }]), true);
  expect(patch.tools).toEqual({ parallel: false });
});

test("a row with no tools gains no tool cell, and caching one upstream leaves unstated is not stated", async () => {
  const { patch, cite } = await generationPatchOf(
    constructed(
      [
        { ["supported_parameters"]: ["temperature"], ["supports_implicit_caching"]: true },
        { ["supported_parameters"]: ["temperature"], ["supports_tool_choice"]: { required: true, function: true, none: true } },
      ],
      ["temperature"],
    ),
    true,
  );
  // The control: the upstream list was read.
  expect(cite?.cite).toMatch(/\/endpoints: /u);
  expect(patch).not.toHaveProperty("tools");
  expect(patch).not.toHaveProperty("turns");
});

test("Mythos 5: a list that names no upstream leaves the model row's union, and the cite says so", async () => {
  const { patch, cite } = await generationPatchOf(MYTHOS_5, true);
  expect(patch.sampling).toEqual({ stop: true });
  expect(cite?.cite).toMatch(/\/models: .*not read or named none$/u);
});

test("with no upstream list the model row's union stands, and the cite names the model list", async () => {
  const { patch, cite } = await generationPatchOf(DEEPSEEK_V3_2, false);
  expect(patch.sampling).toMatchObject({ topK: expect.any(Object), minP: expect.any(Object), seed: true, stop: true });
  expect(patch.turns).toBeUndefined();
  expect(cite?.cite).toMatch(/\/models: .*not read or named none$/u);
});
