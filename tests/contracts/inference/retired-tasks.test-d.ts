// An authored provider row cannot name a retired task; only the stored read-back parse admits one, to drop it.
// @subject packages/contracts/src/inference/provider-schema.ts
import type { ProviderDef, ProviderDefInput, ProviderRoute, RETIRED_TASKS, storedProviderDefSchema } from "@orb/contracts/inference";
import { expectTypeOf, test } from "vitest";
import type { z } from "zod";

/** The authored flat spelling of a row: the arm of {@link ProviderDefInput} that names one wire. */
type ProviderDefFlatInput = Extract<ProviderDefInput, { readonly wire: unknown }>;

type RetiredTask = (typeof RETIRED_TASKS)[number];

test("a built-in or uploaded row that names a retired task does not compile", () => {
  // Both authored spellings: the flat document's `serves` and a route's.
  expectTypeOf<RetiredTask>().not.toExtend<NonNullable<ProviderDefFlatInput["serves"]>[number]>();
  expectTypeOf<RetiredTask>().not.toExtend<NonNullable<ProviderRoute["serves"]>[number]>();
});

test("the stored read-back parse yields the same definition shape the authored parse does", () => {
  expectTypeOf<z.output<typeof storedProviderDefSchema>>().toEqualTypeOf<ProviderDef>();
});
