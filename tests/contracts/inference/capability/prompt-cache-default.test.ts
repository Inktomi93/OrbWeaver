// @subject packages/contracts/src/inference/capability/reads.ts
// The prompt-cache settings a connection with none stored runs on a route. The turn and the editor read this one
// default: markers are on only where the route takes them, a stated default wins, and a route that caches by itself
// alone runs no markers by default.

import { connectionPromptCache, SHIPPED_PROMPT_CACHE, TURNS_FLOOR } from "@orb/contracts/inference";
import { makeCapability, makeGenerationCapability } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";

const implicitOnly = makeCapability(makeGenerationCapability({ turns: { ...TURNS_FLOOR, providerImplicitPromptCache: true } }));
const markers = makeCapability(makeGenerationCapability({ turns: { ...TURNS_FLOOR, explicitPromptCache: true, promptCacheFormat: "cache-control" } }));
const statedOff = makeCapability(
  makeGenerationCapability({
    turns: { ...TURNS_FLOOR, explicitPromptCache: true, promptCacheFormat: "cache-control", promptCacheDefaultEnabled: false },
  }),
);

test("a route that caches by itself, with no stated default, runs no markers by default", () => {
  expect(connectionPromptCache(null, implicitOnly).enabled).toBe(false);
  // The positive control: a route that takes markers runs them, so the false above is the route's and not the helper's.
  expect(connectionPromptCache(null, markers).enabled).toBe(true);
});

test("a stated default beats the route's marker support, and stored settings beat both", () => {
  expect(connectionPromptCache(null, statedOff).enabled).toBe(false);
  expect(connectionPromptCache({ ...SHIPPED_PROMPT_CACHE, enabled: true }, statedOff).enabled).toBe(true);
});
