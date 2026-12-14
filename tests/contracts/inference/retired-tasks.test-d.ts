// An authored provider row cannot name a retired task; only the stored read-back parse admits one, to drop it.
// @subject packages/contracts/src/inference/provider-schema.ts
import type { ProviderDef, ProviderRoute, RETIRED_TASKS } from "@orb/contracts/inference";
import type { ProviderDefFlatInput } from "@orb/testkit/iso";
import { expectTypeOf, test } from "vitest";
import type { z } from "zod";
import type { storedProviderDefSchema } from "#contracts/inference/provider-schema.ts";

type RetiredTask = (typeof RETIRED_TASKS)[number];

test("a built-in or uploaded row that names a retired task does not compile", () => {
  // Both authored spellings: the flat document's `serves` and a route's.
  expectTypeOf<RetiredTask>().not.toExtend<NonNullable<ProviderDefFlatInput["serves"]>[number]>();
  expectTypeOf<RetiredTask>().not.toExtend<NonNullable<ProviderRoute["serves"]>[number]>();
});

test("the stored read-back parse yields the same definition shape the authored parse does", () => {
  expectTypeOf<z.output<typeof storedProviderDefSchema>>().toEqualTypeOf<ProviderDef>();
});
