// A resolved feature set holds a declared path only the features parse minted, so an unparsed string cannot stand in
// for one and reach the key check's URL.
// @subject packages/contracts/src/inference/features.ts
import type { AdminProviderPatch, DeclaredPath, EndpointFeatures } from "@orb/contracts/inference";
import { expectTypeOf, test } from "vitest";

test("a plain string is not a declared path", () => {
  expectTypeOf<string>().not.toExtend<DeclaredPath>();
  expectTypeOf<{ keyCheckPath: string }>().not.toExtend<EndpointFeatures>();
  // The admin edit verb takes the router's parsed patch, so it needs no parse of its own for a path.
  expectTypeOf<{ features: { rerankPath: string } }>().not.toExtend<AdminProviderPatch>();
});

test("the parse yields a declared path for every path field", () => {
  expectTypeOf<NonNullable<EndpointFeatures["keyCheckPath"]>>().toEqualTypeOf<DeclaredPath>();
  expectTypeOf<NonNullable<EndpointFeatures["rerankPath"]>>().toEqualTypeOf<DeclaredPath>();
  expectTypeOf<NonNullable<EndpointFeatures["sleep"]>["wakePath"]>().toEqualTypeOf<DeclaredPath>();
});
