import type { UpdateCheck } from "@orb/kit/version-identity";
import { expectTypeOf, test } from "vitest";

test("update verdicts correlate upstream identity and explanatory failure", () => {
  expectTypeOf<{ status: "behind"; remote: null; reason: null }>().not.toExtend<UpdateCheck>();
  expectTypeOf<{ status: "unknown"; remote: null; reason: null }>().not.toExtend<UpdateCheck>();
  expectTypeOf<{ status: "unknown"; remote: null; reason: string }>().toExtend<UpdateCheck>();
});
