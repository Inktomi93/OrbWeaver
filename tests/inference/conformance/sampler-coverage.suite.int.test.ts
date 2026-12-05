// @subject packages/contracts/src/inference/builtin-providers.ts
// @subject packages/inference/src/capability/sources/curated/loader.ts
// @subject packages/inference/src/capability/sources/measured/loader.ts
// The generation floor's sampler set is empty and a stated set replaces it, so a built-in chat row reaches a sampler
// only through a source that states one. Every built-in row names where its samplers come from, keyed by the row
// table's own ids so a new row fails to compile until it says, and each case proves through the production resolve
// that the connection takes exactly the knobs that source states: a provider row for any model, a catalog list's
// supported parameters, a model family's or a measured row, or none because the wire exposes no sampler knob. The
// expected set is read off the source tier's own rows, so a fold or a higher tier that drops a knob fails here, while a
// deliberate edit to the source row moves both sides.
import type { CapabilityOverride, ProviderDef, RouteKey, SamplerKnob } from "@orb/contracts/inference";
import { BUILTIN_PROVIDERS, modelIdSchema, primaryRoute, providerTasks, SAMPLER_KNOBS } from "@orb/contracts/inference";
import type { ModelId } from "@orb/kit/ids";
import { forEachNonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { BUILTIN_PROVIDER_ROWS } from "#contracts/inference/builtin-providers.ts";
import { curatedRows } from "#inference/capability/sources/curated/loader.ts";
import { measuredRows } from "#inference/capability/sources/measured/loader.ts";
import { createRuntimeRoot, RUNTIME_ENDPOINT, RUNTIME_KEY, RUNTIME_TOKEN } from "../roles/runtime.fixtures.ts";

type BuiltinProviderId = (typeof BUILTIN_PROVIDER_ROWS)[number]["id"];
/** The tier a source row is read from: the curated rows, or the dated probe rows that outrank them. */
type Tier = "curated" | "measured";
const ROWS_OF: Readonly<Record<Tier, (query: { readonly model: ModelId; readonly route: RouteKey }) => readonly CapabilityOverride[]>> = {
  curated: curatedRows,
  measured: measuredRows,
};

/** One model a source row describes, and the tier whose row states its set. */
interface Described {
  readonly model: string;
  readonly tier: Tier;
}

/** Where a row's samplers come from. `family` names models a family or measured row covers, each with the module that
 *  states its set (an empty set included). */
type SamplerSource =
  | { readonly kind: "provider-row" }
  | { readonly kind: "catalog"; readonly listed: (model: string, parameters: readonly string[]) => unknown }
  | { readonly kind: "family"; readonly models: readonly [Described, ...Described[]] }
  | { readonly kind: "none-by-wire"; readonly why: string }
  | { readonly kind: "no-chat" };

const PLAIN_MODEL = "vendor/plain-model";
const LISTED_PARAMETERS = ["max_tokens", "temperature", "min_p"] as const;
const LISTED_KNOBS: readonly SamplerKnob[] = ["temperature", "minP"];

const SOURCES = {
  google: { kind: "family", models: [{ model: "gemini-2.5-flash", tier: "curated" }] },
  // OpenRouter's catalog states each model's `supported_parameters` (advertised/openrouter.ts).
  openrouter: {
    kind: "catalog",
    listed: (model, parameters) => ({
      data: [{ id: model, architecture: { ["input_modalities"]: ["text"], ["output_modalities"]: ["text"] }, ["supported_parameters"]: parameters }],
    }),
  },
  // The direct wire's sets are the probe's measured rows: a 4.6 model takes the samplers, a 5 model only `stop`.
  anthropic: {
    kind: "family",
    models: [
      { model: "claude-sonnet-4-6", tier: "measured" },
      { model: "claude-opus-5", tier: "measured" },
    ],
  },
  "claude-sub": { kind: "none-by-wire", why: "the Claude runtime exposes no sampler knob" },
  "claude-api": { kind: "none-by-wire", why: "the Claude runtime exposes no sampler knob" },
  // gpt-4.1 takes OpenAI's own set; the gpt-5 family refuses temperature and the other samplers.
  openai: {
    kind: "family",
    models: [
      { model: "gpt-4.1", tier: "curated" },
      { model: "gpt-5", tier: "curated" },
    ],
  },
  nanogpt: { kind: "provider-row" },
  literouter: { kind: "provider-row" },
  // curated/deepseek.ts states the ranges the service's own range errors gave, for its direct ids.
  deepseek: { kind: "family", models: [{ model: "deepseek-flash", tier: "curated" }] },
  vllm: { kind: "provider-row" },
  "lm-studio": { kind: "provider-row" },
  ollama: { kind: "provider-row" },
  "llama-cpp": { kind: "provider-row" },
  koboldcpp: { kind: "provider-row" },
  "custom-openai": { kind: "provider-row" },
  "local-light": { kind: "no-chat" },
} as const satisfies Record<BuiltinProviderId, SamplerSource>;

const SOURCE_OF: Readonly<Record<string, SamplerSource>> = SOURCES;
// LiteRouter's list states a model's parameters on most rows, so it has the catalog arm too.
const LITEROUTER_CATALOG: SamplerSource = {
  kind: "catalog",
  listed: (model, parameters) => ({ data: [{ id: model, type: "chat", variant: "full-context", ["supported_parameters"]: parameters }] }),
};

const ROWS = BUILTIN_PROVIDERS.map((row) => ({ id: row.id, row, source: SOURCE_OF[row.id] }));

/** The knobs a sampling set takes: a range or a flag set on. `exclusive` and the order and Mirostat lists name no knob. */
function takenKnobs(sampling: Readonly<Record<string, unknown>> | undefined): readonly SamplerKnob[] {
  return SAMPLER_KNOBS.filter((knob) => {
    const value = sampling?.[knob];
    return value !== undefined && value !== false;
  }).toSorted();
}

/** The set the source tier states for `model` on `provider`'s leading route: the last row of that tier, in composition
 *  order, that states a sampling set, because a stated set replaces whole. A model nothing describes reads the
 *  provider row's own any-model row. */
function statedKnobs(tier: Tier, provider: ProviderDef, model: string): readonly SamplerKnob[] {
  const { wire, apis } = primaryRoute(provider);
  const route: RouteKey = { provider: provider.id, wire, api: apis[0] ?? null, nativeChat: null, samplerEnvelope: null };
  const stated = ROWS_OF[tier]({ model: modelIdSchema.parse(model), route }).findLast((row) => row.generation?.sampling !== undefined);
  return takenKnobs(stated?.generation?.sampling);
}

function keyFor(auth: (typeof BUILTIN_PROVIDERS)[number]["auth"]): { readonly key?: string } {
  if (auth === "apiKey") {
    return { key: RUNTIME_KEY };
  }
  return auth === "oauthToken" ? { key: RUNTIME_TOKEN } : {};
}

const EMPTY_LIST = { object: "list", data: [], models: [] };

async function samplersOf(row: (typeof BUILTIN_PROVIDERS)[number], model: string, list: unknown = EMPTY_LIST): Promise<readonly SamplerKnob[]> {
  await using root = await createRuntimeRoot({ providerFetch: () => Promise.resolve(Response.json(list)) });
  const principal = await root.principalFor(root.ownerId);
  const { key } = keyFor(row.auth);
  const credential = key === undefined ? null : await root.services.credentials.add({ principal, provider: row.id, key });
  const baseUrl = row.auth === "endpoint" ? RUNTIME_ENDPOINT : null;
  const created = await root.services.connection.create({ principal, providerId: row.id, credentialId: credential?.id ?? null, baseUrl, model });
  const { capability } = await root.services.connection.capabilities({
    reach: "full",
    principal,
    connectionId: created.id,
    signal: new AbortController().signal,
  });
  return takenKnobs(capability.kind === "generation" ? capability.generation.sampling : undefined);
}

test("every built-in row states its sampler source, and only a row that serves no chat says no-chat", () => {
  expect(ROWS.filter(({ source }) => source === undefined).map(({ id }) => id)).toEqual([]);
  const chatless = ROWS.filter(({ row }) => !providerTasks(row).includes("chat")).map(({ id }) => id);
  expect(ROWS.filter(({ source }) => source?.kind === "no-chat").map(({ id }) => id)).toEqual(chatless);
});

forEachNonEmpty(
  ROWS.flatMap(({ id, row, source }) => (source?.kind === "provider-row" ? [{ id, row }] : [])),
  "provider rows",
  ({ id, row }) => {
    test(`${id} takes exactly the samplers its provider row states, for a model nothing else describes`, async () => {
      const stated = statedKnobs("curated", row, PLAIN_MODEL);
      // An absence control: a provider row that states nothing would make the equality below vacuous.
      expect(stated).not.toEqual([]);
      expect(await samplersOf(row, PLAIN_MODEL)).toEqual(stated);
    });
  },
);

type Listed = Extract<SamplerSource, { kind: "catalog" }>["listed"];
const catalogOf = (source: SamplerSource | undefined): Listed[] => (source?.kind === "catalog" ? [source.listed] : []);

forEachNonEmpty(
  ROWS.flatMap(({ id, row, source }) =>
    [...catalogOf(source), ...(id === "literouter" ? catalogOf(LITEROUTER_CATALOG) : [])].map((listed) => ({ id, row, listed })),
  ),
  "catalog rows",
  ({ id, row, listed }) => {
    test(`${id} takes a model's samplers from the parameters its list states`, async () => {
      expect(await samplersOf(row, PLAIN_MODEL, listed(PLAIN_MODEL, LISTED_PARAMETERS))).toEqual(LISTED_KNOBS.toSorted());
    });
  },
);

forEachNonEmpty(
  ROWS.flatMap(({ id, row, source }) => (source?.kind === "family" ? source.models.map(({ model, tier }) => ({ id, row, model, tier })) : [])),
  "family and measured rows",
  ({ id, row, model, tier }) => {
    test(`${id} takes exactly the samplers its source states for ${model}`, async () => {
      expect(await samplersOf(row, model)).toEqual(statedKnobs(tier, row, model));
    });
  },
);

forEachNonEmpty(
  ROWS.flatMap(({ id, row, source }) => (source?.kind === "none-by-wire" ? [{ id, row, why: source.why }] : [])),
  "rows with no sampler knob",
  ({ id, row, why }) => {
    test(`${id} takes no sampler because the wire has no knob for one`, async () => {
      expect(statedKnobs("curated", row, "claude-opus-5"), why).toEqual([]);
      expect(await samplersOf(row, PLAIN_MODEL), why).toEqual([]);
    });
  },
);
