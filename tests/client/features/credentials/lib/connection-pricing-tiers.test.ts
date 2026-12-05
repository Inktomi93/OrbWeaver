// @subject packages/client/src/features/credentials/lib/connection-fact-model.ts
// The connection editor declares a prompt-length price step the way the cost fold reads it. A step opens at the flat
// price and is then edited leaf by leaf, a price the provider row already states keeps its steps when one leaf is
// overridden, Reset removes a declared step whole, and every patch the editor builds parses through the declared schema.

import type { DeclaredKeys } from "@orb/client/lib";
import { factRowId } from "@orb/client/lib";
import type { DeclaredCapability, EndpointFeatures } from "@orb/contracts/inference";
import { declaredCapabilitySchema, providerIdSchema, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import type { FactRow } from "#client/features/credentials/lib/connection-fact-model.ts";
import { parseFactValue, quirkFactRows, withDeclaredOverride, withoutDeclaredOverride } from "#client/features/credentials/lib/connection-fact-model.ts";

const THRESHOLD = ["features", "pricing", "tiers", 0, "minPromptTokens"] as const;
const TIER_IN = ["features", "pricing", "tiers", 0, "inputPerMTok"] as const;
const TIER_OUT = ["features", "pricing", "tiers", 0, "outputPerMTok"] as const;

const FLAT: EndpointFeatures = { pricing: { inputPerMTok: 1, outputPerMTok: 2 } };
const STEPPED: EndpointFeatures = { pricing: { inputPerMTok: 1, outputPerMTok: 2, tiers: [{ minPromptTokens: 200_000, inputPerMTok: 3, outputPerMTok: 6 }] } };

function rowsOf(provider: EndpointFeatures, declared: DeclaredCapability | null): readonly FactRow[] {
  return quirkFactRows({ layers: [provider], label: "Provider", servedAs: providerIdSchema.parse(VLLM_PROVIDER_ID), ownServer: true }, declared?.features);
}

function rowAt(rows: readonly FactRow[], keys: DeclaredKeys): FactRow {
  const row = rows.find((candidate) => factRowId(candidate.keys) === factRowId(keys));
  if (row === undefined) {
    throw new Error(`the editor draws no row at ${factRowId(keys)}`);
  }
  return row;
}

function declare(provider: EndpointFeatures, declared: DeclaredCapability | null, keys: DeclaredKeys, raw: string): DeclaredCapability {
  const row = rowAt(rowsOf(provider, declared), keys);
  const patch = withDeclaredOverride(declared, row, parseFactValue(row.edit, raw));
  // The control that makes every step below honest: the patch the editor sends is one the server's schema takes.
  expect(declaredCapabilitySchema.safeParse(patch).success).toBe(true);
  return patch;
}

test("a flat price offers the threshold alone, and declaring it opens a step at the flat price", () => {
  const rows = rowsOf(FLAT, null);
  expect(rowAt(rows, THRESHOLD)).toMatchObject({ value: "not set: one flat price", overridden: false });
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
