import { expect, test } from "@orb/testkit/tooling";
import { CACHE_ROUTES, missingCredential, ROUTE_SPECS } from "@orb/tooling/cache-check";

test("every route is required: without a credential none of them can measure", () => {
  const verdicts = Object.fromEntries(CACHE_ROUTES.map((route) => [route, missingCredential(ROUTE_SPECS[route]).verdict]));
  expect(verdicts).toEqual({ direct: "ERROR", openrouter: "ERROR", "agent-sdk": "ERROR" });
});

test("an optional route with no credential is SKIPPED and names the stage DB as its other source", () => {
  const optional = { ...ROUTE_SPECS["agent-sdk"], required: false };
  const { verdict, reason } = missingCredential(optional);
  expect(verdict).toBe("SKIPPED");
  expect(reason).toContain(`set ${optional.credentialEnv}`);
  expect(reason).toContain(`keep a ${optional.providerId} credential in the stage DB`);
});

test("agent-sdk runs on the API-key row, never the subscription, and only when named", () => {
  expect(ROUTE_SPECS["agent-sdk"].providerId).toBe("claude-api");
  expect(ROUTE_SPECS["agent-sdk"].runByDefault).toBe(false);
});

test("no route lists a known failure", () => {
  expect(CACHE_ROUTES.map((route) => ROUTE_SPECS[route].knownFailures)).toEqual([{}, {}, {}]);
});
