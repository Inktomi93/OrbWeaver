// @subject packages/contracts/src/inference/builtin-providers.ts
// @subject packages/inference/src/capability/sources/curated/loader.ts
// @subject packages/inference/src/capability/sources/measured/loader.ts
// The generation floor's sampler set is empty and a stated set replaces it, so a built-in chat row reaches a sampler
// only through a source that states one. Every built-in row names where its samplers come from, keyed by the row
// table's own ids so a new row fails to compile until it says, and each case proves through the production resolve
// that the connection takes exactly the knob set this suite states for that source: a provider row for any model, a
// catalog list's supported parameters, a model family's or a measured row, or none because the wire exposes no sampler
// knob. The sets are written here, not read through the row lookup, so a broken route match or a fold that drops a knob
// fails here. A family also states the set for a model it does not describe, which is empty: a row that matches past
// its route (an authored-row set reaching a built-in row) fills it.
import type { SamplerKnob } from "@orb/contracts/inference";
import { BUILTIN_PROVIDERS, CUSTOM_OPENAI_PROVIDER_ID, LITEROUTER_PROVIDER_ID, providerTasks, SAMPLER_KNOBS } from "@orb/contracts/inference";
import { forEachNonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { capabilityReadOf } from "@orb/testkit/node/helpers";
import type { BUILTIN_PROVIDER_ROWS } from "#contracts/inference/builtin-providers.ts";
import { createRuntimeRoot, RUNTIME_ENDPOINT, RUNTIME_KEY, RUNTIME_TOKEN } from "../roles/runtime.fixtures.ts";

type BuiltinProviderId = (typeof BUILTIN_PROVIDER_ROWS)[number]["id"];
type Knobs = readonly SamplerKnob[];

/** One model a family or measured row describes, and the knob set its source states for it. */
interface Described {
  readonly model: string;
  readonly expected: Knobs;
}

/** Where a row's samplers come from, with the knob set each case expects. A family names at least one model whose set
 *  is not empty, the control that an empty resolve fails, and the set a model it does not describe takes. */
type SamplerSource =
  | { readonly kind: "provider-row"; readonly expected: Knobs }
  | { readonly kind: "catalog"; readonly listed: (model: string, parameters: readonly string[]) => unknown }
  | { readonly kind: "family"; readonly models: readonly [Described, ...Described[]]; readonly undescribed: Knobs }
  | { readonly kind: "none-by-wire"; readonly why: string }
  | { readonly kind: "no-chat" };

const PLAIN_MODEL = "vendor/plain-model";
const LISTED_PARAMETERS = ["max_tokens", "temperature", "min_p"] as const;
const LISTED_KNOBS: Knobs = ["temperature", "minP"];

const SOURCES = {
  // Gemini 3.5 and later accept temperature, top-p and top-k and ignore them, so the row states seed and stop only.
  google: { kind: "family", models: [{ model: "gemini-3.8-flash", expected: ["seed", "stop"] }], undescribed: [] },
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
      { model: "claude-sonnet-4-6", expected: ["stop", "temperature", "topK", "topP"] },
      { model: "claude-opus-5-5", expected: ["stop"] },
    ],
    undescribed: [],
  },
  "claude-sub": { kind: "none-by-wire", why: "the Claude runtime exposes no sampler knob" },
  "claude-api": { kind: "none-by-wire", why: "the Claude runtime exposes no sampler knob" },
  // gpt-4.1 takes OpenAI's own set; the gpt-6 family refuses temperature and the other samplers.
  openai: {
    kind: "family",
    models: [
      { model: "gpt-4.1", expected: ["frequencyPenalty", "logitBias", "presencePenalty", "seed", "stop", "temperature", "topP"] },
      { model: "gpt-6.2-sol", expected: [] },
    ],
    undescribed: [],
  },
  nanogpt: {
    kind: "provider-row",
    expected: [
      "banEos",
      "frequencyPenalty",
      "logitBias",
      "minP",
      "mirostatEta",
      "mirostatMode",
      "mirostatTau",
      "presencePenalty",
      "repetitionPenalty",
      "seed",
      "stop",
      "temperature",
      "topA",
      "topK",
      "topP",
      "typicalP",
    ],
  },
  literouter: { kind: "provider-row", expected: ["temperature"] },
  // curated/deepseek.ts states the ranges the service's own range errors gave, for its direct ids.
  deepseek: { kind: "family", models: [{ model: "deepseek-flash", expected: ["stop", "temperature", "topP"] }], undescribed: [] },
  vllm: {
    kind: "provider-row",
    expected: [
      "banEos",
      "bannedStrings",
      "frequencyPenalty",
      "logitBias",
      "minP",
      "presencePenalty",
      "repetitionPenalty",
      "seed",
      "stop",
      "temperature",
      "topK",
      "topP",
    ],
  },
  "lm-studio": {
    kind: "provider-row",
    expected: ["frequencyPenalty", "logitBias", "presencePenalty", "repetitionPenalty", "seed", "stop", "temperature", "topK", "topP"],
  },
  ollama: {
    kind: "provider-row",
    expected: ["frequencyPenalty", "minP", "presencePenalty", "repetitionPenalty", "repetitionPenaltyRange", "seed", "stop", "temperature", "topK", "topP"],
  },
  "llama-cpp": {
    kind: "provider-row",
    expected: [
      "adaptiveDecay",
      "adaptiveTarget",
      "banEos",
      "bannedStrings",
      "dryAllowedLength",
      "dryBase",
      "dryMultiplier",
      "dryPenaltyLastN",
      "drySequenceBreakers",
      "dynatempExponent",
      "dynatempRange",
      "frequencyPenalty",
      "logitBias",
      "minKeep",
      "minP",
      "mirostatEta",
      "mirostatMode",
      "mirostatTau",
      "presencePenalty",
      "repetitionPenalty",
      "repetitionPenaltyRange",
      "seed",
      "stop",
      "temperature",
      "topK",
      "topNSigma",
      "topP",
      "typicalP",
      "xtcProbability",
      "xtcThreshold",
    ],
  },
  koboldcpp: {
    kind: "provider-row",
    expected: [
      "adaptiveDecay",
      "adaptiveTarget",
      "banEos",
      "bannedStrings",
      "dryAllowedLength",
      "dryBase",
      "dryMultiplier",
      "dryPenaltyLastN",
      "drySequenceBreakers",
      "dynatempExponent",
      "dynatempRange",
      "logitBias",
      "minP",
      "mirostatEta",
      "mirostatMode",
      "mirostatTau",
      "presencePenalty",
      "repetitionPenalty",
      "repetitionPenaltyRange",
      "seed",
      "smoothingCurve",
      "smoothingFactor",
      "stop",
      "temperature",
      "topA",
      "topK",
      "topNSigma",
      "topP",
      "typicalP",
      "xtcProbability",
      "xtcThreshold",
    ],
  },
  [CUSTOM_OPENAI_PROVIDER_ID]: {
    kind: "provider-row",
    expected: ["frequencyPenalty", "logitBias", "presencePenalty", "seed", "stop", "temperature", "topP"],
  },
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
function takenKnobs(sampling: Readonly<Record<string, unknown>> | undefined): Knobs {
  return SAMPLER_KNOBS.filter((knob) => {
    const value = sampling?.[knob];
    return value !== undefined && value !== false;
  }).toSorted();
}

function keyFor(auth: (typeof BUILTIN_PROVIDERS)[number]["auth"]): { readonly key?: string } {
  if (auth === "apiKey") {
    return { key: RUNTIME_KEY };
  }
  return auth === "oauthToken" ? { key: RUNTIME_TOKEN } : {};
}

const EMPTY_LIST = { object: "list", data: [], models: [] };

async function samplersOf(row: (typeof BUILTIN_PROVIDERS)[number], model: string, list: unknown = EMPTY_LIST): Promise<Knobs> {
  await using root = await createRuntimeRoot({ providerFetch: () => Promise.resolve(Response.json(list)) });
  const principal = await root.principalFor(root.ownerId);
  const { key } = keyFor(row.auth);
  const credential = key === undefined ? null : await root.services.credentials.add({ principal, provider: row.id, key });
  const baseUrl = row.auth === "endpoint" ? RUNTIME_ENDPOINT : null;
  const created = await root.services.connection.create({ principal, providerId: row.id, credentialId: credential?.id ?? null, baseUrl, model });
  const { capability } = capabilityReadOf(
    await root.services.connection.capabilities({
      reach: "full",
      principal,
      connectionId: created.id,
      signal: new AbortController().signal,
    }),
  );
  return takenKnobs(capability.kind === "generation" ? capability.generation.sampling : undefined);
}

test("every built-in row states its sampler source, and only a row that serves no chat says no-chat", () => {
  expect(ROWS.filter(({ source }) => source === undefined).map(({ id }) => id)).toEqual([]);
  const chatless = ROWS.filter(({ row }) => !providerTasks(row).includes("chat")).map(({ id }) => id);
  expect(ROWS.filter(({ source }) => source?.kind === "no-chat").map(({ id }) => id)).toEqual(chatless);
});

test("every provider row and every family states a set that is not empty, so an empty resolve fails its case", () => {
  const empty = ROWS.flatMap(({ id, source }) => {
    if (source?.kind === "provider-row") {
      return source.expected.length === 0 ? [id] : [];
    }
    return source?.kind === "family" && source.models.every(({ expected }) => expected.length === 0) ? [id] : [];
  });
  expect(empty).toEqual([]);
});

forEachNonEmpty(
  ROWS.flatMap(({ id, row, source }) => (source?.kind === "provider-row" ? [{ id, row, expected: source.expected }] : [])),
  "provider rows",
  ({ id, row, expected }) => {
    test(`${id} takes exactly the samplers its provider row states, for a model nothing else describes`, async () => {
      expect(await samplersOf(row, PLAIN_MODEL)).toEqual(expected.toSorted());
    });
  },
);

type Listed = Extract<SamplerSource, { kind: "catalog" }>["listed"];
const catalogOf = (source: SamplerSource | undefined): Listed[] => (source?.kind === "catalog" ? [source.listed] : []);

forEachNonEmpty(
  ROWS.flatMap(({ id, row, source }) =>
    [...catalogOf(source), ...(id === LITEROUTER_PROVIDER_ID ? catalogOf(LITEROUTER_CATALOG) : [])].map((listed) => ({ id, row, listed })),
  ),
  "catalog rows",
  ({ id, row, listed }) => {
    test(`${id} takes a model's samplers from the parameters its list states`, async () => {
      expect(await samplersOf(row, PLAIN_MODEL, listed(PLAIN_MODEL, LISTED_PARAMETERS))).toEqual(LISTED_KNOBS.toSorted());
    });
  },
);

forEachNonEmpty(
  ROWS.flatMap(({ id, row, source }) =>
    source?.kind === "family"
      ? [...source.models, { model: PLAIN_MODEL, expected: source.undescribed }].map(({ model, expected }) => ({ id, row, model, expected }))
      : [],
  ),
  "family and measured rows",
  ({ id, row, model, expected }) => {
    test(`${id} takes exactly the samplers its source states for ${model}`, async () => {
      expect(await samplersOf(row, model)).toEqual(expected.toSorted());
    });
  },
);

forEachNonEmpty(
  ROWS.flatMap(({ id, row, source }) => (source?.kind === "none-by-wire" ? [{ id, row, why: source.why }] : [])),
  "rows with no sampler knob",
  ({ id, row, why }) => {
    test(`${id} takes no sampler because the wire has no knob for one`, async () => {
      expect(await samplersOf(row, PLAIN_MODEL), why).toEqual([]);
    });
  },
);
