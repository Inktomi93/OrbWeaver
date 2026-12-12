// @subject packages/client/src/features/credentials/lib/connection-editor-model.ts
// A rerank row the user describes that states a rerank path and no body cannot rerank: no server's body is guessed for
// another, so the resolver reads it requirement-unmet. The editor says so under Purpose, naming the body and the Endpoint
// quirks row that sets it, and that row offers each body by name. Stating one clears the note. A row that states no path
// either gets a note for each fact it leaves unset, read from the same rule the resolver reads.

import { factRowId } from "@orb/client/lib";
import { CUSTOM_OPENAI_PROVIDER_ID, declaredCapabilitySchema, RERANK_REQUEST, RERANK_REQUESTS } from "@orb/contracts/inference";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Locator, Page } from "@playwright/test";
import { CONNECTION_EDITOR_TIER_TITLES, ENDPOINT_QUIRKS_LABEL, factOverrideName, factSaveName } from "#client/features/credentials/lib/credentials-names.ts";
import { RERANK_PATH_NAME, RERANK_REQUEST_NAME } from "#client/lib/endpoint-feature-leaves.ts";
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
  "connection.update",
  "connection.embedSpaceChangePreview",
] as const;
const LABEL = "Own reranker box";
// The note and the quirk row are both addressed by the fact's path in the connection's declared block.
const RERANK_BODY = factRowId(["features", "rerankRequest"]);
const RERANK_PATH = factRowId(["features", "rerankPath"]);
const NOTES = '[data-slot="connection-purpose-notes"]';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

const namePrefix = (spelled: string): RegExp => new RegExp(`^${RegExp.escape(spelled.trim())}`, "u");
const noteOf = (page: Page, fact: string = RERANK_BODY): Locator => page.locator(`${NOTES} [data-fact="${fact}"]`);

type HarnessCaller = Awaited<ReturnType<Awaited<ReturnType<typeof createServerHarness>>["internalCallerFor"]>>;

/** A rerank row the user describes on their own server, stating `server` facts. */
function describedRerankRow(caller: HarnessCaller, server: { readonly rerankPath?: string }): ReturnType<HarnessCaller["connection"]["create"]> {
  return caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: "http://127.0.0.1:8080/v1",
    model: "own-reranker",
    label: LABEL,
    declared: declaredCapabilitySchema.parse({
      kind: "rerank",
      rerank: { maxInputTokens: 8192, input: ["text"], instructionAware: false },
      server: { detectServer: false, ...server },
    }),
  });
}
const quirkRowOf = (page: Page): Locator => page.locator(`[data-fact="${RERANK_BODY}"]:not(${NOTES} *)`);

test("a described rerank row with no rerank body says so under Purpose, its quirk row offers each body, and stating one clears the note", async ({
  mount,
  page,
}) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  const created = await describedRerankRow(caller, { rerankPath: "/rerank" });
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 390, appearance: appearanceSettingsSchema.parse({}) });
  await page.locator('[data-slot="list-row-body"]').filter({ hasText: LABEL }).click();

  const note = noteOf(page);
  await expect(note).toBeVisible();
  await expect(note).toContainText(RERANK_REQUEST_NAME);
  await expect(note).toContainText(ENDPOINT_QUIRKS_LABEL);
  // The row states its path, so no path note.
  await expect(noteOf(page, RERANK_PATH)).toHaveCount(0);

  await page.getByRole("button", { name: namePrefix(CONNECTION_EDITOR_TIER_TITLES.advanced) }).click();
  const row = quirkRowOf(page);
  await row.getByRole("button", { name: namePrefix(factOverrideName("")) }).click();
  await row.getByRole("combobox").click();
  await expect(page.getByRole("option")).toHaveText([...RERANK_REQUESTS]);
  await page.getByRole("option", { name: RERANK_REQUEST.scoreParams, exact: true }).click();
  await row.getByRole("button", { name: namePrefix(factSaveName("")) }).click();

  // The control: the stated body is stored, and the note that asked for it is gone.
  await expect.poll(async () => (await caller.connection.get({ connectionId: created.id })).declared?.server?.rerankRequest).toBe(RERANK_REQUEST.scoreParams);
  await expect(note).toHaveCount(0);
});

test("a described rerank row with neither a rerank path nor a body gets a note for each under Purpose", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  await describedRerankRow(caller, {});
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 390, appearance: appearanceSettingsSchema.parse({}) });
  await page.locator('[data-slot="list-row-body"]').filter({ hasText: LABEL }).click();

  await expect(noteOf(page, RERANK_PATH)).toContainText(RERANK_PATH_NAME);
  await expect(noteOf(page, RERANK_BODY)).toContainText(RERANK_REQUEST_NAME);
});
