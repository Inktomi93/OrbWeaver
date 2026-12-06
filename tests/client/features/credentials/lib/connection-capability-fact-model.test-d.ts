// @subject packages/client/src/features/credentials/lib/connection-capability-fact-model.ts
// The client's fact rows are typed by the wire's leaves. Each block's row table is nested by every fact's keys the
// block's schema has, so a leaf added to the schema without a row fails `tsc` here; a row names its leaf with a key
// chain into its root, so a mark key, a renamed leaf or a typo fails `tsc` in the catalogue that names it.

import type { DeclaredKeys, FactLeaf } from "@orb/client/lib";
import type { DeclaredCapability, EndpointFeatures, LeafKeys } from "@orb/contracts/inference";
import { expectTypeOf, test } from "vitest";
import type { CAPABILITY_ROWS, CapabilityRowTable, GENERATION_ROWS } from "#client/features/credentials/lib/connection-capability-fact-model.ts";

const NUMBER_EDIT = { kind: "number", count: true } as const;

test("every block's row table has a row list for exactly its leaves", () => {
  // A per-cell level nests under its key; a fact sits at its own keys.
  expectTypeOf<keyof (typeof GENERATION_ROWS)["context"]>().toEqualTypeOf<Extract<LeafKeys<"generation">, readonly ["context", string]>[1]>();
  expectTypeOf<keyof (typeof CAPABILITY_ROWS)["embedding"]>().toEqualTypeOf<LeafKeys<"embedding">[0]>();
  expectTypeOf<keyof (typeof CAPABILITY_ROWS)["rerank"]>().toEqualTypeOf<LeafKeys<"rerank">[0]>();
  // A table that leaves one leaf out is not a row table, so a new leaf with no row fails where the table is declared.
  type Context = CapabilityRowTable<"generation">["context"];
  expectTypeOf<Omit<CapabilityRowTable<"generation">, "context"> & { readonly context: Omit<Context, "window"> }>().not.toExtend<
    CapabilityRowTable<"generation">
  >();
});

test("a capability row names its leaf with a key chain the declared block has", () => {
  const window: FactLeaf<DeclaredCapability> = { keys: ["generation", "context", "window"], name: "context window", edit: NUMBER_EDIT };
  expectTypeOf(window.keys).toExtend<DeclaredKeys>();
  // @ts-expect-error a retired mark is no leaf of the declared block
  const mark: FactLeaf<DeclaredCapability> = { keys: ["generation", "context", "windowEstimated"], name: "guessed", edit: NUMBER_EDIT };
  // @ts-expect-error a dotted string is not a key chain
  const dotted: FactLeaf<DeclaredCapability> = { keys: "generation.context.window", name: "context window", edit: NUMBER_EDIT };
  expectTypeOf([mark, dotted]).toBeArray();
});

test("a renamed leaf fails the row that still names its old key", () => {
  // The declared block with the window renamed: the row the catalogue holds no longer names a leaf of it.
  interface Renamed {
    readonly generation?: { readonly context?: { readonly windowSize?: number } };
  }
  // @ts-expect-error the old key is gone from the renamed root
  const stale: FactLeaf<Renamed> = { keys: ["generation", "context", "window"], name: "context window", edit: NUMBER_EDIT };
  const current: FactLeaf<Renamed> = { keys: ["generation", "context", "windowSize"], name: "context window", edit: NUMBER_EDIT };
  expectTypeOf([stale, current]).toBeArray();
});

test("a quirk row names its leaf with a key chain the provider features have", () => {
  const price: FactLeaf<EndpointFeatures> = { keys: ["pricing", "tiers", 0, "minPromptTokens"], name: "price step", edit: NUMBER_EDIT };
  // @ts-expect-error a feature the provider row does not have
  const typo: FactLeaf<EndpointFeatures> = { keys: ["pricing", "inputPerMtok"], name: "price in", edit: NUMBER_EDIT };
  expectTypeOf([price, typo]).toBeArray();
});
