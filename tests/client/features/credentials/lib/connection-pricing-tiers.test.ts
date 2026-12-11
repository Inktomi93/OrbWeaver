// @subject packages/client/src/features/credentials/lib/connection-fact-model.ts
// The connection editor declares a prompt-length price step the way the cost fold reads it. A step opens at the flat
// price and is then edited leaf by leaf, a price the provider row already states keeps its steps when one leaf is
// overridden, Reset removes a declared step whole, and every patch the editor builds parses through the declared schema.
// A declared price is the user's whole statement for the route, so it never carries a rate the editor draws no row for.

import type { DeclaredKeys, FactRow, FeatureKeys, QuirkLeaf, RouteDeclared } from "@orb/client/lib";
import { ENDPOINT_FEATURE_LEAVES_BY_FIELD, factRowId } from "@orb/client/lib";
import type { EndpointFeatures, PricedUsage } from "@orb/contracts/inference";
import { declaredCapabilitySchema, declaredPathSchema, estimatedCostOf, OWN_SERVER_FEATURES, TOKENS_PER_MTOK } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { parseFactValue, quirkFactRows, withDeclaredOverride, withoutDeclaredOverride } from "#client/features/credentials/lib/connection-fact-model.ts";
import { declaredFromRouteView } from "#client/features/credentials/lib/connection-route-scope.ts";

/** The route the editor writes the price for: vLLM's chat route. */
const CHAT_ROUTE = { wire: "openai-compat", api: "chat-completions", path: null } as const;

const THRESHOLD = ["features", "pricing", "tiers", 0, "minPromptTokens"] as const;
const TIER_IN = ["features", "pricing", "tiers", 0, "inputPerMTok"] as const;
const TIER_OUT = ["features", "pricing", "tiers", 0, "outputPerMTok"] as const;

const FLAT: EndpointFeatures = { pricing: { inputPerMTok: 1, outputPerMTok: 2 } };
const STEPPED: EndpointFeatures = { pricing: { inputPerMTok: 1, outputPerMTok: 2, tiers: [{ minPromptTokens: 200_000, inputPerMTok: 3, outputPerMTok: 6 }] } };

function rowsOf(provider: EndpointFeatures, declared: RouteDeclared | null): readonly FactRow[] {
  return quirkFactRows({ layers: [provider], label: "Provider", ownServerFeatures: OWN_SERVER_FEATURES, ownServer: true }, declared?.features);
}

/** The editor's own definition of the leaf at `keys`, whose unset words and value format the row must carry. */
function leafAt(field: keyof typeof ENDPOINT_FEATURE_LEAVES_BY_FIELD, keys: FeatureKeys): QuirkLeaf {
  const leaf = ENDPOINT_FEATURE_LEAVES_BY_FIELD[field].find((candidate) => candidate.keys.join("/") === keys.join("/"));
  if (leaf === undefined) {
    throw new Error(`the editor defines no leaf at ${keys.join("/")}`);
  }
  return leaf;
}

function rowAt(rows: readonly FactRow[], keys: DeclaredKeys): FactRow {
  const row = rows.find((candidate) => factRowId(candidate.keys) === factRowId(keys));
  if (row === undefined) {
    throw new Error(`the editor draws no row at ${factRowId(keys)}`);
  }
  return row;
}

function declare(provider: EndpointFeatures, declared: RouteDeclared | null, keys: DeclaredKeys, raw: string): RouteDeclared {
  const row = rowAt(rowsOf(provider, declared), keys);
  const patch = withDeclaredOverride(declared, row, parseFactValue(row.edit, raw));
  // The control that makes every step below honest: the patch the editor sends is one the server's schema takes.
  expect(declaredCapabilitySchema.safeParse(declaredFromRouteView(null, CHAT_ROUTE, patch)).success).toBe(true);
  return patch;
}

test("a flat price offers the threshold alone, and declaring it opens a step at the flat price", () => {
  const rows = rowsOf(FLAT, null);
  expect(rowAt(rows, THRESHOLD)).toMatchObject({ value: leafAt("pricing", ["pricing", "tiers", 0, "minPromptTokens"]).unset, overridden: false });
  expect(rows.map((row) => factRowId(row.keys))).not.toContain(factRowId(TIER_IN));

  const opened = declare(FLAT, null, THRESHOLD, "100000");
  expect(opened.features?.pricing).toEqual({ inputPerMTok: 1, outputPerMTok: 2, tiers: [{ minPromptTokens: 100_000, inputPerMTok: 1, outputPerMTok: 2 }] });

  // The step's own prices now draw, and one is edited without disturbing the rest of the step.
  const priced = declare(FLAT, opened, TIER_IN, "5");
  expect(priced.features?.pricing?.tiers).toEqual([{ minPromptTokens: 100_000, inputPerMTok: 5, outputPerMTok: 2 }]);
  expect(rowAt(rowsOf(FLAT, priced), TIER_IN)).toMatchObject({ overridden: true });
});

test("Reset on a declared step removes the whole step and keeps the flat price", () => {
  const opened = declare(FLAT, null, THRESHOLD, "100000");
  const reset = withoutDeclaredOverride(opened, rowAt(rowsOf(FLAT, opened), THRESHOLD));
  expect(reset?.features?.pricing).toEqual({ inputPerMTok: 1, outputPerMTok: 2 });
});

test("overriding one leaf of a price the provider row states keeps the provider's steps", () => {
  const patch = declare(STEPPED, null, TIER_OUT, "9");
  expect(patch.features?.pricing).toEqual({ inputPerMTok: 1, outputPerMTok: 2, tiers: [{ minPromptTokens: 200_000, inputPerMTok: 3, outputPerMTok: 9 }] });

  const base = declare(STEPPED, null, ["features", "pricing", "inputPerMTok"] as const, "1.5");
  expect(base.features?.pricing?.tiers).toEqual([{ minPromptTokens: 200_000, inputPerMTok: 3, outputPerMTok: 6 }]);
});

// The provider row's flat price, a dated step the vendor announced and an audio rate: the shape of the shipped Gemini
// Flash rows. The editor draws a row for neither the step nor the audio rate.
const DATED_AND_AUDIO = {
  pricing: {
    inputPerMTok: 0.75,
    outputPerMTok: 3.75,
    inputByModality: { audio: { inputPerMTok: 1 } },
    datedSteps: [{ from: "2027-01-01", inputPerMTok: 1.5, outputPerMTok: 7.5 }],
  },
} as const satisfies EndpointFeatures;
const MILLION_IN: PricedUsage = {
  tokensIn: TOKENS_PER_MTOK,
  tokensOut: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  reasoningTokens: null,
  tokenDetails: null,
  cacheWriteTtl: null,
};
const MILLION_AUDIO_IN: PricedUsage = { ...MILLION_IN, tokenDetails: { input: [{ modality: "audio", tokens: TOKENS_PER_MTOK }] } };

test("a declared price is the whole price for the route: no step or modality rate the editor cannot show bills it", () => {
  const keys = rowsOf(DATED_AND_AUDIO, null).map((row) => factRowId(row.keys));
  expect(keys).not.toContain(factRowId(["features", "pricing", "datedSteps"]));
  expect(keys).not.toContain(factRowId(["features", "pricing", "inputByModality"]));

  const pricing = declare(DATED_AND_AUDIO, null, ["features", "pricing", "inputPerMTok"] as const, "0.2").features?.pricing;
  expect(pricing).toEqual({ inputPerMTok: 0.2, outputPerMTok: 3.75 });
  // The declared input price holds on both sides of the provider's step date, and audio input pays it too.
  const before = Date.parse("2026-12-31T00:00:00Z");
  const after = Date.parse("2027-01-02T00:00:00Z");
  expect(estimatedCostOf(pricing, MILLION_IN, before).costUsd).toBeCloseTo(0.2, 12);
  expect(estimatedCostOf(pricing, MILLION_IN, after).costUsd).toBeCloseTo(0.2, 12);
  expect(estimatedCostOf(pricing, MILLION_AUDIO_IN, before).costUsd).toBeCloseTo(0.2, 12);
  // The control: the provider's own price, undeclared, still bills its step and its audio rate.
  expect(estimatedCostOf(DATED_AND_AUDIO.pricing, MILLION_IN, after).costUsd).toBeCloseTo(1.5, 12);
  expect(estimatedCostOf(DATED_AND_AUDIO.pricing, MILLION_AUDIO_IN, before).costUsd).toBeCloseTo(1, 12);
});

test("a declared price adopts only the prompt-length step the editor draws, without that step's modality rate", () => {
  const twoSteps = {
    pricing: {
      inputPerMTok: 1,
      outputPerMTok: 2,
      tiers: [
        { minPromptTokens: 200_000, inputPerMTok: 3, outputPerMTok: 6, inputByModality: { audio: { inputPerMTok: 9 } } },
        { minPromptTokens: 500_000, inputPerMTok: 5, outputPerMTok: 10 },
      ],
    },
  } as const satisfies EndpointFeatures;
  const pricing = declare(twoSteps, null, ["features", "pricing", "outputPerMTok"] as const, "2.5").features?.pricing;
  expect(pricing).toEqual({ inputPerMTok: 1, outputPerMTok: 2.5, tiers: [{ minPromptTokens: 200_000, inputPerMTok: 3, outputPerMTok: 6 }] });
});

// A route whose price states every part the editor draws a row for: a reranker's request fee beside the token rates, the cache
// and one-hour cache write rates, and a reasoning rate.
const FULL_PRICE = {
  pricing: {
    inputPerMTok: 1,
    outputPerMTok: 2,
    cacheReadPerMTok: 0.1,
    cacheWritePerMTok: 1.25,
    cacheWrite1hPerMTok: 2,
    reasoningPerMTok: 3,
    perRequestUsd: 0.01,
  },
} as const satisfies EndpointFeatures;
const OPTIONAL_PART_KEYS = ["cacheReadPerMTok", "cacheWritePerMTok", "cacheWrite1hPerMTok", "reasoningPerMTok", "perRequestUsd"] as const;

test.for(OPTIONAL_PART_KEYS)("a flat price offers a row for its %s, and declaring it adds that part to the base pair", (part) => {
  expect(rowAt(rowsOf(FLAT, null), ["features", "pricing", part])).toMatchObject({ value: leafAt("pricing", ["pricing", part]).unset, overridden: false });
  const declared = declare(FLAT, null, ["features", "pricing", part], "0.5");
  expect(declared.features?.pricing).toEqual({ inputPerMTok: 1, outputPerMTok: 2, [part]: 0.5 });
});

test("declaring one rate keeps every other part the route states, so a declared rate never erases the request fee or a cache rate", () => {
  const pricing = declare(FULL_PRICE, null, ["features", "pricing", "inputPerMTok"] as const, "0.2").features?.pricing;
  expect(pricing).toEqual({ ...FULL_PRICE.pricing, inputPerMTok: 0.2 });
  // A million input tokens at the declared rate, plus the fee the route still charges for the request. The route states a
  // reasoning rate, so the turn says how many of its output tokens were reasoning.
  const turn: PricedUsage = { ...MILLION_IN, reasoningTokens: 0 };
  expect(estimatedCostOf(pricing, turn, Date.parse("2026-12-31T00:00:00Z")).costUsd).toBeCloseTo(0.21, 12);
});

// Declaring one part of a price the route states adopts every other part the editor draws (the base pair, each optional rate and
// the prompt-length step), and a declared price replaces the route's whole price. So a declared price is one unit: Reset on any
// of its parts clears all of them, and never leaves a half price that the schema refuses or that bills a rate nobody chose.
const FULL_PRICE_WITH_STEP = {
  pricing: { ...FULL_PRICE.pricing, tiers: [{ minPromptTokens: 200_000, inputPerMTok: 3, outputPerMTok: 6 }] },
} as const satisfies EndpointFeatures;

test.for(["inputPerMTok", "outputPerMTok", ...OPTIONAL_PART_KEYS] as const)(
  "Reset on the %s of a declared price clears every part that declaring it adopted",
  (part) => {
    const declared = declare(FULL_PRICE_WITH_STEP, null, ["features", "pricing", "inputPerMTok"] as const, "0.2");
    // The control: the declaration did adopt the whole price, step included, so there is something beyond the part to clear.
    expect(declared.features?.pricing).toEqual({ ...FULL_PRICE_WITH_STEP.pricing, inputPerMTok: 0.2 });
    const reset = withoutDeclaredOverride(declared, rowAt(rowsOf(FULL_PRICE_WITH_STEP, declared), ["features", "pricing", part]));
    expect(reset).toBeNull();
  },
);

test("the flat fee row shows the fee it holds, and an unset sleeping key draws a row with no override", () => {
  const fee = rowAt(rowsOf({ pricing: { inputPerMTok: 1, outputPerMTok: 2, perRequestUsd: 0.002 } }, null), ["features", "pricing", "perRequestUsd"]);
  expect(fee.value).toBe(leafAt("pricing", ["pricing", "perRequestUsd"]).format?.(0.002));
  const sleeping = rowAt(
    rowsOf({ sleep: { isSleepingPath: declaredPathSchema.parse("/is_sleeping"), wakePath: declaredPathSchema.parse("/wake_up") } }, null),
    ["features", "sleep", "sleepingKey"],
  );
  expect(sleeping).toMatchObject({ value: leafAt("sleep", ["sleep", "sleepingKey"]).unset, overridden: false });
});
