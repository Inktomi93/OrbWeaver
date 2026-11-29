import { routeTrpc, SETTINGS_VIEWER_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createFirstBootHarness } from "@orb/testkit/node/composed";
import type { Locator, Page } from "@playwright/test";
import { CONFIG_ADVANCED_THEME_TOOLS_NAME, CONFIG_NEW_THEME_LEAD, CONFIG_THEME_CSS_FIELD_NAME } from "#client/features/config/lib/config-control-names.ts";
import { DIAGNOSTIC_SEVERITY_LABEL } from "#ui/code-editor/code-editor-names.ts";
import {
  OWNER_CSS_APPEARANCE_ATTRIBUTES,
  OWNER_CSS_SHELL_CLASSES,
  OWNER_CSS_SLOTS,
  OWNER_CSS_TOKEN_VARS,
} from "../../../../../packages/client/owner-css-surface.ts";
import type { FirstBootStory } from "./_first-boot-stories.tsx";

// The custom-CSS editor, reached the way an author reaches it: Settings → Appearance → a new theme → advanced tools.

const SLOT = OWNER_CSS_SLOTS[0];
const TOKEN = OWNER_CSS_TOKEN_VARS[0];
const SHELL_CLASS = OWNER_CSS_SHELL_CLASSES[0];

let root: Awaited<ReturnType<typeof createFirstBootHarness>>;

test.afterEach(async () => {
  await root[Symbol.asyncDispose]();
});

async function openThemeCssEditor(page: Page): Promise<void> {
  // The first edit mints a theme: its reads and autosave must belong to the same fresh root.
  await routeTrpc(
    page,
    serveCorpusProcedures(await root.internalCallerFor(root.ownerId), [
      ...SETTINGS_VIEWER_PROCEDURES,
      "settings.getUserSettings",
      "settings.listThemes",
      "settings.getAppSettingsWithOverrides",
      "settings.duplicateTheme",
      "settings.updateTheme",
    ]),
  );
}

async function typeIntoEditor(page: Page, text: string): Promise<void> {
  await page.getByRole("button", { name: new RegExp(`^${RegExp.escape(CONFIG_NEW_THEME_LEAD)}`, "u") }).click();
  await page.getByRole("button", { name: CONFIG_ADVANCED_THEME_TOOLS_NAME }).click();
  const editor = page.getByRole("textbox", { name: CONFIG_THEME_CSS_FIELD_NAME });
  await editor.click();
  await page.keyboard.type(text);
}

const completionOption = (page: Page, label: string): Locator => page.locator(".cm-tooltip-autocomplete [role=option]").filter({ hasText: label });

test.beforeEach(async ({ mount, page }) => {
  root = await createFirstBootHarness();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openThemeCssEditor(page);
  await mount<typeof FirstBootStory>("tests/client/features/config/surfaces/_first-boot-stories/FirstBootStory", {
    group: "appearance",
    phone: false,
    width: 900,
  });
});

test('[data-slot=" offers slot names and nothing else', async ({ page }) => {
  await typeIntoEditor(page, `[data-slot="${SLOT.slice(0, -1)}`);
  await expect(completionOption(page, SLOT)).toBeVisible();
  await expect(completionOption(page, TOKEN)).toHaveCount(0);
  await expect(completionOption(page, SHELL_CLASS)).toHaveCount(0);
});

test("var(-- offers tokens", async ({ page }) => {
  await typeIntoEditor(page, `a { color: var(${TOKEN.slice(0, -1)}`);
  await expect(completionOption(page, TOKEN)).toBeVisible();
  await expect(completionOption(page, SLOT)).toHaveCount(0);
});

test(".shell- offers shell classes", async ({ page }) => {
  await typeIntoEditor(page, `.${SHELL_CLASS.slice(0, -1)}`);
  await expect(completionOption(page, SHELL_CLASS)).toBeVisible();
  await expect(completionOption(page, SLOT)).toHaveCount(0);
});

const APPEARANCE_ATTRIBUTE = OWNER_CSS_APPEARANCE_ATTRIBUTES[0];

test("an appearance attribute prefix offers the appearance attributes, then their values", async ({ page }) => {
  await typeIntoEditor(page, `[${APPEARANCE_ATTRIBUTE.name.slice(0, -1)}`);
  await expect(completionOption(page, APPEARANCE_ATTRIBUTE.name)).toBeVisible();
  await expect(completionOption(page, SLOT)).toHaveCount(0);
  await page.keyboard.type(`${APPEARANCE_ATTRIBUTE.name.slice(-1)}="`);
  for (const value of APPEARANCE_ATTRIBUTE.values) {
    await expect(completionOption(page, value)).toBeVisible();
  }
});

// The live region the editor announces its diagnostics through.
const diagnosticsRegion = (page: Page): Locator =>
  page.locator('[aria-live="polite"]').filter({
    hasText: new RegExp(
      Object.values(DIAGNOSTIC_SEVERITY_LABEL)
        .map((word) => RegExp.escape(word))
        .join("|"),
      "u",
    ),
  });

test("a planted stale slot warns in the editor and names the closest current slot", async ({ page }) => {
  await typeIntoEditor(page, `[data-slot="${SLOT}z"] { color: red; }`);
  await expect(page.locator(".cm-lint-marker-warning")).toHaveCount(1);
  await expect(diagnosticsRegion(page)).toContainText(`[data-slot="${SLOT}"]`);
});

test("a current slot raises no warning", async ({ page }) => {
  await typeIntoEditor(page, `[data-slot="${SLOT}"] { color: red; }`);
  await expect(page.getByRole("textbox", { name: CONFIG_THEME_CSS_FIELD_NAME })).toContainText(`[data-slot="${SLOT}"]`);
  await expect(page.locator(".cm-lint-marker-warning")).toHaveCount(0);
});

test("accepting a slot completion writes the name into the selector", async ({ page }) => {
  await typeIntoEditor(page, `[data-slot="${SLOT.slice(0, -1)}`);
  await completionOption(page, SLOT).click();
  await expect(page.getByRole("textbox", { name: CONFIG_THEME_CSS_FIELD_NAME })).toContainText(`[data-slot="${SLOT}"`);
});
