// @subject packages/client/src/features/credentials/lib/connection-capability-fact-model.ts
// The tool-calls fact row says, under its value, that a reply which calls a tool comes back with no text on a server where it
// does, and says whether a source stated it. An own server that states tools and nothing about prose is read as silent by the
// endpoint floor, so its note says assumed; a server that states the silence says it plainly; one that states prose survives
// carries no note.
import { factRowId } from "@orb/client/lib";
import { VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Page } from "@playwright/test";
import { CONNECTION_EDITOR_TIER_TITLES, CONNECTION_TOOLS_SILENCE_NOTES } from "#client/features/credentials/lib/credentials-names.ts";
import type { ConnectionActionGroupsStory } from "./_connection-action-groups-stories.tsx";

const STORY = "tests/client/features/credentials/components/_connection-action-groups-stories/ConnectionActionGroupsStory";
const READS = [
  "sessions.me",
  "settings.getUserSettings",
  "connection.list",
  "connection.listBindings",
  "credentials.list",
  "connection.providersAvailable",
  "connection.catalogModels",
  "connection.get",
  "connection.capabilities",
  "connection.resolveExplain",
] as const;
const TOOLS_ROW = factRowId(["generation", "tools"]);

const CASES = [
  { label: "Own assumed box", tools: { parallel: true }, note: CONNECTION_TOOLS_SILENCE_NOTES.assumed },
  { label: "Own stated box", tools: { parallel: true, silencesProse: true }, note: CONNECTION_TOOLS_SILENCE_NOTES.stated },
  { label: "Own speaking box", tools: { parallel: true, silencesProse: false }, note: undefined },
] as const;

async function openAdvanced(page: Page, label: string): Promise<void> {
  await page.locator('[data-slot="list-row-body"]').filter({ hasText: label }).click();
  await page.getByRole("button", { name: new RegExp(`^${RegExp.escape(CONNECTION_EDITOR_TIER_TITLES.advanced)}`, "u") }).click();
}

test("the tool-calls row names the silenced prose in the words its source earns, and a server that states prose survives has no note", async ({
  mount,
  page,
}) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  for (const [index, { label, tools }] of CASES.entries()) {
    await caller.connection.create({
      providerId: VLLM_PROVIDER_ID,
      credentialId: null,
      baseUrl: `http://127.0.0.1:${8000 + index}/v1`,
      model: "own-model",
      label,
      declared: { kind: "generation", server: { detectServer: false }, generation: { tools } },
    });
  }
  await routeTrpc(page, serveCorpusProcedures(caller, READS));

  for (const { label, note } of CASES) {
    await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 1280, appearance: appearanceSettingsSchema.parse({}) });
    await openAdvanced(page, label);
    const row = page.locator(`[data-fact="${TOOLS_ROW}"]`);
    // Every case shows the row itself, so an absent note is a decision and not an empty page.
    await expect(row).toBeVisible();
    for (const candidate of Object.values(CONNECTION_TOOLS_SILENCE_NOTES)) {
      await expect(row.getByText(candidate, { exact: true })).toHaveCount(candidate === note ? 1 : 0);
    }
  }
});
