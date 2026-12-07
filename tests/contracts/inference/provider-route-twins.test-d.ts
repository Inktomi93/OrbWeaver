// A route as an author writes it and the route the canonical row holds are one shape: a field added to one schema alone
// is stripped by its twin on the stored-row read, so the pair must not drift.
// @subject packages/contracts/src/inference/provider-schema.ts
import type { ProviderRoute, ProviderRouteInput } from "@orb/contracts/inference";
import { expectTypeOf, test } from "vitest";

// The authored `path` is plain text and the canonical one is branded, so the pair is compared by its fields.
test("the authored route and the canonical route have the same fields", () => {
  expectTypeOf<keyof ProviderRoute>().toEqualTypeOf<keyof ProviderRouteInput>();
});
