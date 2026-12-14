// @subject packages/inference/src/backends/agent-sdk/catalog.ts
// @subject packages/inference/src/backends/agent-sdk/index.ts
// The model list the runtime answers is read row by row. The vendor's types say what a runtime is meant to send, not what
// a given version sends, so a row the schema cannot read costs only itself: the readable rows list, and the skipped row is
// named on a warn line. A list with no readable row is refused whole, so nothing is held or stored for it.
import { builtinAgentSdkRow } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { physicalSdkScenario } from "@orb/testkit/node/composed";
import { SECRET_BOX_TEST_KEY } from "@orb/testkit/node/helpers";
import { vi } from "vitest";
import { createServerHarness } from "../../roles/runtime.fixtures.ts";

const READABLE = { value: "sonnet", resolvedModel: "claude-sonnet-5-5", displayName: "Sonnet", description: "the default", supportsEffort: false };
// An effort level outside the vocabulary: the one field a runtime version can send that the schema refuses.
const UNREADABLE = {
  value: "odd",
  displayName: "Odd",
  description: "an effort level no schema knows",
  supportsEffort: true,
  supportedEffortLevels: ["no-such-level"],
};
const KEY = "catalog-rows-secret-0123456789";

async function listingOf(models: readonly Record<string, unknown>[]): Promise<{ listing: Awaited<ReturnType<typeof draft>>; warned: readonly string[] }> {
  await using edge = physicalSdkScenario({ models: [...models] });
  await using root = await createServerHarness({ secretBoxKey: SECRET_BOX_TEST_KEY, sdkSpawn: edge.spawn, startJobs: false });
  using warn = vi.spyOn(root.logger, "warn");
  const listing = await draft(root);
  return { listing, warned: warn.mock.calls.map(([, message]) => String(message)) };

  async function draft(harness: typeof root): ReturnType<typeof harness.services.connection.draftCatalogModels> {
    const principal = await harness.principalFor(harness.ownerId);
    const row = builtinAgentSdkRow("apiKey");
    const key = await harness.services.credentials.add({ principal, provider: row.id, key: KEY });
    return await harness.services.connection.draftCatalogModels({ signal: new AbortController().signal, principal, providerId: row.id, credentialId: key.id });
  }
}

test("a row the schema cannot read is skipped and named, and its readable neighbour still lists", { tags: "slow" }, async () => {
  const { listing, warned } = await listingOf([UNREADABLE, READABLE]);
  expect(listing).toMatchObject({ listed: true, models: [{ id: "sonnet" }] });
  expect(listing.listed && listing.models).toHaveLength(1);
  expect(warned.filter((message) => message.includes("odd"))).toHaveLength(1);
});

test("a list whose every row is unreadable is refused whole, and the same rows with one readable one list", { tags: "slow" }, async () => {
  const refused = await listingOf([UNREADABLE]);
  expect(refused.listing.listed).toBe(false);
  expect(refused.listing).toMatchObject({ listed: false, reason: expect.stringContaining("odd") });
  const control = await listingOf([UNREADABLE, READABLE]);
  expect(control.listing.listed).toBe(true);
});

test("a row whose alias names no model is skipped from the listing and named on a warn line", { tags: "slow" }, async () => {
  const { listing, warned } = await listingOf([{ ...READABLE, value: " ", displayName: "Blank" }, READABLE]);
  expect(listing).toMatchObject({ listed: true, models: [{ id: "sonnet" }] });
  expect(listing.listed && listing.models).toHaveLength(1);
  expect(warned.filter((message) => message.includes("alias"))).toHaveLength(1);
});
