// The open connection is a drilled member of the settings Connections list, so its header is the one detail template: its Back
// leads the row on a desktop shell, and on a phone the topbar carries that same Back in the place of "Back to Settings" while the
// row's own stands down, so one Back is on screen and it returns to Connections. The connection's name is the pane's h2, and its
// visible name keeps one line instead of breaking inside a model id. The shell, the settings panes and the editor are the
// production ones over a corpus root.
// @subject packages/client/src/features/credentials/components/connection-editor-unavailable.tsx
import { sectionBackName } from "@orb/client/lib";
import { VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import type { ShellAmbientStory } from "@orb/testkit/browser";
import { seedShellState } from "@orb/testkit/browser/spec";
import { createShellAmbientReads, routeTrpc, SECTION_LABELS, SECTION_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import type { Locator, Page } from "@playwright/test";
import { CONNECTIONS_GROUP_LABEL } from "#client/features/credentials/lib/credentials-names.ts";
import { DIALOG_VERBS } from "#client/lib/dialog-verbs.ts";

const STORY = "tests/support/browser/ct-shell-reads-stories/ShellAmbientStory";
const READS = [
  ...SECTION_PROCEDURES,
  "connection.list",
  "connection.listBindings",
  "credentials.list",
  "connection.providersAvailable",
  "connection.catalogModels",
  "connection.get",
  "connection.capabilities",
  "connection.resolveExplain",
  "search.spaceStatus",
] as const;
// A model id with no space to break at: the name's one way to wrap is inside a token.
const LABEL = "OpenRouter · anthropic/claude-opus-5.5-with-a-long-unbreakable-model-identifier";
const BACK = sectionBackName(CONNECTIONS_GROUP_LABEL);
const ONE_LINE_RATIO = 1.5;

/** Mounts the production shell on the settings section, opens Connections and then the witness connection's editor. */
async function openEditor(
  page: Page,
  corpus: Parameters<typeof createShellAmbientReads>[0],
  root: Awaited<ReturnType<typeof createCorpusHarness>>,
  mountShell: () => Promise<unknown>,
): Promise<{ readonly header: Locator; readonly row: Locator }> {
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.connection.create({
    providerId: VLLM_PROVIDER_ID,
    credentialId: null,
    baseUrl: "http://127.0.0.1:8000/v1",
    model: "own-header-model",
    label: LABEL,
    declared: { kind: "generation", server: { detectServer: false } },
  });
  await routeTrpc(page, { ...createShellAmbientReads(corpus, root.ownerId), ...serveCorpusProcedures(caller, READS) });
  await seedShellState(page, { activeSection: "config", panelOverrides: { config: { list: "docked", context: "docked" } } });
  await mountShell();
  await page
    .getByRole("button", { name: new RegExp(`^${CONNECTIONS_GROUP_LABEL}`, "u") })
    .first()
    .click();
  const row = page.locator('[data-slot="list-row-body"]').filter({ hasText: LABEL });
  await row.click();
  return { header: page.locator('[data-slot="config-drill-header"]'), row };
}

test.describe("desktop shell", () => {
  test.use({ hasTouch: false, isMobile: false, viewport: { width: 1440, height: 900 } });

  test("the editor's header names the connection as the h2, on one line, with the one Back to Connections", async ({ corpus, mount, page }) => {
    await using root = await createCorpusHarness();
    const { header, row } = await openEditor(page, corpus, root, () => mount<typeof ShellAmbientStory>(STORY, {}));
    await expect(header.getByRole("heading", { level: 2, name: LABEL, exact: true })).toHaveCount(1);
    const back = header.getByRole("button", { name: BACK, exact: true });
    await expect(back).toBeVisible();
    // The editor autosaves, so Back is its one way out: a Done beside it would be a second name for the same action.
    await expect(header.getByRole("button", { name: DIALOG_VERBS.done, exact: true })).toHaveCount(0);
    await expect(header.getByRole("button")).toHaveCount(1);
    const name = header.locator('[aria-hidden="true"]').filter({ hasText: LABEL });
    await expect(name).toBeVisible();
    const [height, lineHeight] = await name.evaluate((element) => [
      element.getBoundingClientRect().height,
      Number.parseFloat(getComputedStyle(element).lineHeight),
    ]);
    expect(height).toBeLessThanOrEqual(lineHeight * ONE_LINE_RATIO);
    await back.click();
    await expect(header).toHaveCount(0);
    await expect(row).toBeVisible();
  });
});

test.describe("phone shell", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test("one Back is on screen and it returns to Connections, not to Settings", async ({ corpus, mount, page }) => {
    await using root = await createCorpusHarness();
    const { header, row } = await openEditor(page, corpus, root, () => mount<typeof ShellAmbientStory>(STORY, {}));
    await expect(header.getByRole("heading", { level: 2, name: LABEL, exact: true })).toHaveCount(1);
    const topbar = page.getByRole("banner");
    await expect(topbar.getByRole("button", { name: BACK, exact: true })).toBeVisible();
    await expect(topbar.getByRole("button", { name: sectionBackName(SECTION_LABELS.settings), exact: true })).toHaveCount(0);
    await expect(header.getByRole("button", { name: BACK, exact: true })).toBeHidden();
    await expect(header.getByRole("button", { name: DIALOG_VERBS.done, exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: DIALOG_VERBS.done, exact: true }).and(page.locator(":visible"))).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Back to /u }).and(page.locator(":visible"))).toHaveCount(1);
    await topbar.getByRole("button", { name: BACK, exact: true }).click();
    await expect(header).toHaveCount(0);
    await expect(row).toBeVisible();
  });
});
