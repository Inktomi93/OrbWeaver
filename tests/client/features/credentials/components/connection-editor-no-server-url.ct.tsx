// A connection whose provider row names no server URL has no capability to read, and the connection cannot carry a URL
// of its own. Its editor still opens and names the provider that needs a URL, instead of failing the read. A
// connection whose server is named opens the full editor. The shell, the settings panes and the editor are the
// production ones over a corpus root.
// @subject packages/client/src/features/credentials/components/connection-editor.tsx
import { sectionBackName } from "@orb/client/lib";
import { providerDefSchema, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import type { ShellAmbientStory } from "@orb/testkit/browser";
import { seedShellState } from "@orb/testkit/browser/spec";
import { createShellAmbientReads, routeTrpc, SECTION_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import type { Page } from "@playwright/test";
import { CONNECTIONS_GROUP_LABEL } from "#client/features/credentials/lib/credentials-names.ts";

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

// An admin row that names no server and has no key: nothing a connection on it adds can supply one.
const NOWHERE = providerDefSchema.parse({
  id: "acme-nowhere",
  label: "Acme Nowhere",
  auth: "none",
  catalog: "url",
  metered: false,
  routes: [{ wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions"] }],
});
const NOWHERE_LABEL = "No server · nowhere-model";
const NAMED_LABEL = "Own server · named-model";

async function openConnection(page: Page, label: string): Promise<void> {
  await page.locator('[data-slot="list-row-body"]').filter({ hasText: label }).click();
}

test.use({ hasTouch: false, isMobile: false, viewport: { width: 1440, height: 900 } });

test("a connection whose provider names no server URL opens an editor that names the provider that needs one", async ({ corpus, mount, page }) => {
  await using root = await createCorpusHarness();
  const principal = await root.principalFor(root.ownerId);
  const caller = await root.internalCallerFor(root.ownerId);
  await root.services.connection.createAdminProvider({ principal, provider: NOWHERE });
  await caller.connection.create({ providerId: NOWHERE.id, credentialId: null, baseUrl: null, model: "nowhere-model", label: NOWHERE_LABEL });
  await caller.connection.create({
    providerId: VLLM_PROVIDER_ID,
    credentialId: null,
    baseUrl: "http://127.0.0.1:8000/v1",
    model: "named-model",
    label: NAMED_LABEL,
    declared: { kind: "generation", server: { detectServer: false } },
  });
  await routeTrpc(page, { ...createShellAmbientReads(corpus, root.ownerId), ...serveCorpusProcedures(caller, READS) });
  await seedShellState(page, { activeSection: "config", panelOverrides: { config: { list: "docked", context: "docked" } } });
  await mount<typeof ShellAmbientStory>(STORY, {});
  await page
    .getByRole("button", { name: new RegExp(`^${CONNECTIONS_GROUP_LABEL}`, "u") })
    .first()
    .click();

  await openConnection(page, NOWHERE_LABEL);
  const blocked = page.locator('[data-slot="connection-editor-unavailable"]');
  await expect(blocked).toHaveAttribute("data-cause", "no-server-url");
  await expect(blocked.getByText(NOWHERE.label, { exact: false })).toBeVisible();
  await expect(page.locator('[data-slot="connection-editor"]')).toHaveCount(0);

  // Control: a connection whose server is named opens the full editor.
  await page.getByRole("button", { name: sectionBackName(CONNECTIONS_GROUP_LABEL), exact: true }).click();
  await openConnection(page, NAMED_LABEL);
  await expect(page.locator('[data-slot="connection-editor"]')).toBeVisible();
  await expect(blocked).toHaveCount(0);
});
