// The encoder identity reads its features and records its facts by typed keys, so a renamed feature or fact fails tsc at
// the identity instead of reading undefined and moving every image space's fingerprint.
// @subject packages/server/src/primitives/embedding-generation/index.ts
import type { EmbedIdentityFact, EndpointFeatures } from "@orb/contracts/inference";
import { expectTypeOf, test } from "vitest";
import type { connectionFingerprint } from "#server/primitives/embedding-generation/index.ts";

type IdentityFeatures = Parameters<typeof connectionFingerprint>[0]["features"];

test("the identity's features are the endpoint features, so a misspelled feature fails", () => {
  expectTypeOf<IdentityFeatures>().toEqualTypeOf<Readonly<Partial<EndpointFeatures>>>();
  // @ts-expect-error a feature the endpoint features do not declare
  const misspelled: IdentityFeatures = { imageEmbedAPI: "embedding-items" };
  expectTypeOf(misspelled).not.toBeNever();
});

test("a recorded identity fact is one of the named facts, so a misspelled fact fails", () => {
  // @ts-expect-error a fact the identity does not record
  const misspelled: EmbedIdentityFact = "origin";
  expectTypeOf(misspelled).toEqualTypeOf<EmbedIdentityFact>();
});
