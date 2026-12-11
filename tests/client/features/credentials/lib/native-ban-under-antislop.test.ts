// @subject packages/client/src/features/credentials/lib/connection-fact-model.ts
// The native phrase ban's row under an antislop proxy: the proxy enforces the phrases itself, so the ban's switch does
// nothing while it is on, and the row says so instead of promising a cut.
import { factRowId } from "@orb/client/lib";
import type { EndpointFeatures } from "@orb/contracts/inference";
import { OWN_SERVER_FEATURES } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { quirkFactRows } from "#client/features/credentials/lib/connection-fact-model.ts";
import { PHRASE_BAN_INACTIVE_WHY } from "#client/lib/endpoint-feature-leaves.ts";

function phraseBanRow(declared: EndpointFeatures): { readonly inactive?: string } | undefined {
  const rows = quirkFactRows({ layers: [{}], label: "vLLM", ownServerFeatures: OWN_SERVER_FEATURES, ownServer: true }, declared);
  return rows.find((row) => factRowId(row.keys) === factRowId(["features", "phraseBan"]));
}

test("with the antislop proxy on, the native ban's row is inactive and says why; with it off the row is live", () => {
  expect(phraseBanRow({ phraseBan: true, antislop: true })?.inactive).toBe(PHRASE_BAN_INACTIVE_WHY);
  expect(phraseBanRow({ phraseBan: true })).toBeDefined();
  expect(phraseBanRow({ phraseBan: true })?.inactive).toBeUndefined();
});
