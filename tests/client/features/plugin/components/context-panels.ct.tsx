import { spawn } from "node:child_process";
import {
  CHAT_PLUGINS_TAB_LABEL,
  contextPaneLabel,
  contextToggleLabel,
  DEFAULT_APPEARANCE_SETTINGS,
  DETAILS_PANEL_NOUN,
  DIALOG_VERBS,
  MESSAGE_TOOLS_LABEL,
  panelCloseName,
  SIDECAR_PANELS_LABEL,
  SIDECAR_PANELS_NOUN,
} from "@orb/client/lib";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import { DEFAULT_USER_SETTINGS } from "@orb/contracts/settings";
import { seedShellState } from "@orb/testkit/browser/spec";
import type { TrpcRecorder } from "@orb/testkit/ct";
import { createShellAmbientReads, ROOM_PROCEDURES, routeTrpc, SECTION_LABELS, SECTION_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness, makePluginBundle } from "@orb/testkit/node/composed";
import { TOKENS } from "@orb/ui/tokens";
import type { Locator, Page } from "@playwright/test";
import { PLUGIN_ACTIONS_NAME } from "#client/features/plugin/lib/plugin-command-copy.ts";
import { CHAT_PANEL_HIDE_LABEL, showInChatLabel } from "#client/features/plugin/lib/plugin-copy.ts";
import {
  CHAT_PLUGINS_EMPTY_TITLE,
  CHAT_PLUGINS_MANAGE_LABEL,
  CHAT_PLUGINS_OPEN_LABEL,
  movePluginPanelLabel,
} from "#client/features/plugin/lib/plugin-panel-copy.ts";
import { TOAST_CLOSE_NAME } from "#ui/primitives/toast/toast-names.ts";
import type { PluginHideFocusStory } from "./_hide-focus-stories.tsx";

// The edge control names the column with the house verbs, in whichever state it is in.
const SIDECAR_EDGE = new RegExp(`^(?:Show|Hide) ${SIDECAR_PANELS_NOUN}$`, "u");
const DETAILS_EDGE = new RegExp(`^(?:Show|Hide) ${DETAILS_PANEL_NOUN}$`, "u");

test.use({ viewport: { width: 1600, height: 1000 } });

type PanelRoot = Awaited<ReturnType<typeof createCorpusHarness>>;
type PanelCaller = Awaited<ReturnType<PanelRoot["internalCallerFor"]>>;

interface PreparedPanels {
  readonly caller: PanelCaller;
  readonly room: Awaited<ReturnType<PanelCaller["chat"]["listChats"]>>["items"][number];
  readonly installed: Awaited<ReturnType<PanelCaller["plugin"]["install"]>> | null;
  readonly routes: TrpcRecorder;
}

async function preparePanels(root: PanelRoot, page: Page, corpus: Parameters<typeof createShellAmbientReads>[0], register = true): Promise<PreparedPanels> {
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.settings.updateUserSettingsSection({ section: "appearance", patch: DEFAULT_APPEARANCE_SETTINGS });
  await caller.settings.updateUserSettingsSection({ section: "theme", patch: DEFAULT_USER_SETTINGS.theme });
  await caller.settings.updateUserSettingsSection({ section: "profile", patch: DEFAULT_USER_SETTINGS.profile });
  const manifest = pluginManifestSchema.parse({
    id: "context-panels",
    name: "Context witness",
    description: "Synthetic panels for Context composition.",
    version: "1.0.0",
    hostVersion: PLUGIN_HOST_VERSIONS[0],
    entry: PLUGIN_MAIN_ENTRY,
    capabilities: ["ui.surface"],
  });
  const source = ["First", "Second"]
    .map(
      (title) =>
        `orb.host(1).ui.register({ id: "${title.toLowerCase()}", anchor: "chat-flank", title: "${title}", tier: "static", spec: { kind: "stack", children: [{kind: "text", value: "${title} panel content"}, {kind: "textField", name: "note", label: "${title} panel note"}] } });`,
    )
    .join("\n");
  const installed = register
    ? await caller.plugin.install({
        bundleBase64: Buffer.from(makePluginBundle(manifest, source, root.clock.now())).toString("base64"),
        grant: manifest.capabilities,
      })
    : null;
  if (installed !== null) {
    await caller.plugin.setEnabled({ pluginId: installed.id, enabled: true });
  }
  const room = (await caller.chat.listChats({ limit: 1 })).items[0];
  if (room === undefined) {
    throw new Error("The corpus has no room");
  }
  await seedShellState(page, { activeSection: "chats", panelOverrides: { chats: { list: "collapsed", context: "docked" } } });
  const routes = await routeTrpc(page, {
    ...createShellAmbientReads(corpus, root.ownerId),
    ...serveCorpusProcedures(caller, [
      ...SECTION_PROCEDURES,
      ...ROOM_PROCEDURES,
      "plugin.getSurfaceState",
      "plugin.listCommands",
      "settings.updateUserSettingsSection",
      "notifications.presence",
      "rpg.getGame",
      "rpg.listTurnToolCalls",
    ]),
  });
  return { caller, room, installed, routes };
}

/** Opens the sidecar sheet from Message tools; a panel must already be selected for it. */
async function openSidecarSheet(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: MESSAGE_TOOLS_LABEL, exact: true }).click();
  await page.getByRole("menuitem", { name: SIDECAR_PANELS_LABEL, exact: true }).click();
  return page.getByRole("dialog", { name: SIDECAR_PANELS_LABEL, exact: true });
}

test("ordinary plugin panels share Context, collapse independently, and move individually to the sidecar", async ({ corpus, page, mount }) => {
  await using root = await createCorpusHarness(undefined, { pluginSpawn: spawn });
  const { caller, room, installed, routes } = await preparePanels(root, page, corpus);
  if (installed === null) {
    throw new Error("The panel fixture did not install its guest");
  }
  await mount<typeof PluginHideFocusStory>("tests/client/features/plugin/components/_hide-focus-stories/PluginHideFocusStory", { chatId: room.id });
  await page.getByRole("button", { name: PLUGIN_ACTIONS_NAME, exact: true }).click();
  await page.getByRole("menuitem", { name: CHAT_PLUGINS_OPEN_LABEL, exact: true }).click();
  await expect(page.getByRole("tab", { name: CHAT_PLUGINS_TAB_LABEL, exact: true })).toHaveAttribute("aria-selected", "true");
  const context = page.getByRole("region", { name: CHAT_PLUGINS_TAB_LABEL, exact: true });
  await expect(context.getByText("First panel content", { exact: true })).toBeVisible();
  await expect(context.getByText("Second panel content", { exact: true })).toBeVisible();
  await expect(page.locator('[data-slot="plugin-flank"]')).toHaveCount(0);
  await context.getByRole("textbox", { name: "First panel note", exact: true }).fill("Kept while folded");
  await page.screenshot({ path: "reports/plugin-context-wide.png" });
  const first = context.getByRole("button", { name: "Context witness: First", exact: true });
  await first.focus();
  await page.keyboard.press("Enter");
  await expect(first).toHaveAttribute("aria-expanded", "false");
  await expect(context.getByText("First panel content", { exact: true })).toBeHidden();
  await expect(context.getByText("Second panel content", { exact: true })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(context.getByText("First panel content", { exact: true })).toBeVisible();
  await expect(context.getByRole("textbox", { name: "First panel note", exact: true })).toHaveValue("Kept while folded");
  await context.getByRole("button", { name: movePluginPanelLabel("Context witness", "First", true), exact: true }).click();
  const sidecar = page.locator('[data-slot="plugin-flank"]');
  await expect(sidecar.getByText("First panel content", { exact: true })).toBeVisible();
  await expect(context.getByText("Second panel content", { exact: true })).toBeVisible();
  await expect(page.getByText("First panel content", { exact: true })).toHaveCount(1);
  await expect
    .poll(async () => (await caller.settings.getUserSettings()).config.profile.sidecarChatPluginSurfaces)
    .toEqual([{ pluginId: installed.id, surfaceId: "first" }]);
  expect(routes.lastInput("settings.updateUserSettingsSection")).toEqual({
    section: "profile",
    patch: { sidecarChatPluginSurfaces: [{ pluginId: installed.id, surfaceId: "first" }] },
  });
  await page.screenshot({ path: "reports/plugin-context-sidecar.png" });
  await context.getByRole("button", { name: movePluginPanelLabel("Context witness", "Second", true), exact: true }).click();
  await expect(sidecar.getByText("Second panel content", { exact: true })).toBeVisible();
  await context.getByRole("button", { name: movePluginPanelLabel("Context witness", "First", false), exact: true }).click();
  await expect(context.getByText("First panel content", { exact: true })).toBeVisible();
  await context.getByRole("button", { name: movePluginPanelLabel("Context witness", "Second", false), exact: true }).click();
  await expect(context.getByText("Second panel content", { exact: true })).toBeVisible();
  await expect(sidecar).toHaveCount(0);
  await context
    .getByRole("group", { name: "Context witness: First", exact: true })
    .getByRole("button", { name: `${CHAT_PANEL_HIDE_LABEL} Context witness`, exact: true })
    .click();
  await expect(context.getByText("First panel content", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: TOAST_CLOSE_NAME, exact: true }).click();
  await context.getByRole("button", { name: showInChatLabel("Context witness"), exact: true }).click();
  await expect(context.getByText("First panel content", { exact: true })).toBeVisible();
  await expect(context.getByText("Second panel content", { exact: true })).toBeVisible();
  await expect.poll(async () => (await caller.settings.getUserSettings()).config.profile.sidecarChatPluginSurfaces).toEqual([]);
  await expect.poll(async () => (await caller.settings.getUserSettings()).config.profile.hiddenChatPluginIds).toEqual([]);
});

test("keyboard placement hands focus to the return control and back to the restored panel", async ({ corpus, page, mount }) => {
  await using root = await createCorpusHarness(undefined, { pluginSpawn: spawn });
  const { room } = await preparePanels(root, page, corpus);
  await mount<typeof PluginHideFocusStory>("tests/client/features/plugin/components/_hide-focus-stories/PluginHideFocusStory", { chatId: room.id });
  await page.getByRole("tab", { name: CHAT_PLUGINS_TAB_LABEL, exact: true }).click();
  const context = page.getByRole("region", { name: CHAT_PLUGINS_TAB_LABEL, exact: true });
  const move = context.getByRole("button", { name: movePluginPanelLabel("Context witness", "First", true), exact: true });
  await move.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator('[data-slot="plugin-flank"]').getByText("First panel content", { exact: true })).toBeVisible();
  const restore = context.getByRole("button", { name: movePluginPanelLabel("Context witness", "First", false), exact: true });
  await expect(restore).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(context.getByText("First panel content", { exact: true })).toBeVisible();
  await expect(context.getByRole("button", { name: "Context witness: First", exact: true })).toBeFocused();
});

test("the plugin column's edge control keeps its screen position across a hide and a show", async ({ corpus, page, mount }) => {
  await using root = await createCorpusHarness(undefined, { pluginSpawn: spawn });
  const { room } = await preparePanels(root, page, corpus);
  await mount<typeof PluginHideFocusStory>("tests/client/features/plugin/components/_hide-focus-stories/PluginHideFocusStory", { chatId: room.id });
  await page.getByRole("tab", { name: CHAT_PLUGINS_TAB_LABEL, exact: true }).click();
  const context = page.getByRole("region", { name: CHAT_PLUGINS_TAB_LABEL, exact: true });
  await context.getByRole("button", { name: movePluginPanelLabel("Context witness", "First", true), exact: true }).click();
  const edge = page.getByRole("button", { name: SIDECAR_EDGE });
  await expect(edge).toHaveCount(1);
  await expect(edge).toHaveAttribute("aria-expanded", "true");
  const open = await edge.boundingBox();
  await edge.click();
  await expect(edge).toHaveAttribute("aria-expanded", "false");
  await expect.poll(async () => (await edge.boundingBox())?.x).toBeCloseTo(open?.x ?? Number.NaN, 0);
  expect(Math.abs(((await edge.boundingBox())?.y ?? Number.NaN) - (open?.y ?? Number.NaN))).toBeLessThanOrEqual(0.5);
  await edge.click();
  await expect(edge).toHaveAttribute("aria-expanded", "true");
  await expect.poll(async () => (await edge.boundingBox())?.x).toBeCloseTo(open?.x ?? Number.NaN, 0);
  expect(Math.abs(((await edge.boundingBox())?.y ?? Number.NaN) - (open?.y ?? Number.NaN))).toBeLessThanOrEqual(0.5);
});

test("the plugin column's edge control draws a different icon set than the details control at the same edge", async ({ corpus, page, mount }) => {
  await using root = await createCorpusHarness(undefined, { pluginSpawn: spawn });
  const { room } = await preparePanels(root, page, corpus);
  await mount<typeof PluginHideFocusStory>("tests/client/features/plugin/components/_hide-focus-stories/PluginHideFocusStory", { chatId: room.id });
  await page.getByRole("tab", { name: CHAT_PLUGINS_TAB_LABEL, exact: true }).click();
  const context = page.getByRole("region", { name: CHAT_PLUGINS_TAB_LABEL, exact: true });
  await context.getByRole("button", { name: movePluginPanelLabel("Context witness", "First", true), exact: true }).click();
  // The column's edge control mounts after the move settles, and `evaluateAll` does not wait for it.
  const icons = async (name: RegExp): Promise<string[]> => {
    const edge = page.getByRole("button", { name });
    await expect(edge).toHaveCount(1);
    return edge.locator("svg").evaluateAll((svgs) => svgs.map((svg) => Array.from(svg.classList).find((token) => token.startsWith("lucide-")) ?? ""));
  };
  const column = await icons(SIDECAR_EDGE);
  const details = await icons(DETAILS_EDGE);

  expect(column.length).toBeGreaterThan(0);
  expect(details.length).toBeGreaterThan(0);
  expect(column.some((icon) => !details.includes(icon))).toBe(true);
});

test("a room with no plugin panels reserves no sidecar or collapse control and Context teaches the next step", async ({ corpus, page, mount }) => {
  await using root = await createCorpusHarness(undefined, { pluginSpawn: spawn });
  const { room, routes } = await preparePanels(root, page, corpus, false);
  await mount<typeof PluginHideFocusStory>("tests/client/features/plugin/components/_hide-focus-stories/PluginHideFocusStory", { chatId: room.id });
  await page.getByRole("tab", { name: CHAT_PLUGINS_TAB_LABEL, exact: true }).click();
  await expect(page.getByText(CHAT_PLUGINS_EMPTY_TITLE, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: CHAT_PLUGINS_MANAGE_LABEL, exact: true })).toBeEnabled();
  await expect(page.locator('[data-slot="plugin-flank"]')).toHaveCount(0);
  await expect(page.getByRole("button", { name: SIDECAR_EDGE })).toHaveCount(0);
  expect(routes.count("plugin.getSurfaceState")).toBe(0);
});

test.describe("touch placement", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("ordinary panels use mobile Context and only an explicitly selected panel opens in the sidecar sheet", async ({ corpus, page, mount }) => {
    await using root = await createCorpusHarness(undefined, { pluginSpawn: spawn });
    const { room } = await preparePanels(root, page, corpus);
    await mount<typeof PluginHideFocusStory>("tests/client/features/plugin/components/_hide-focus-stories/PluginHideFocusStory", { chatId: room.id });
    await page.getByRole("button", { name: contextToggleLabel(true), exact: true }).click();
    await page.getByRole("tab", { name: CHAT_PLUGINS_TAB_LABEL, exact: true }).click();
    const context = page.getByRole("region", { name: CHAT_PLUGINS_TAB_LABEL, exact: true });
    await expect(context.getByText("First panel content", { exact: true })).toBeVisible();
    await expect(context.getByText("Second panel content", { exact: true })).toBeVisible();
    await page.screenshot({ path: "reports/plugin-context-mobile.png" });
    await context.getByRole("button", { name: movePluginPanelLabel("Context witness", "First", true), exact: true }).click();
    await expect(context.getByRole("button", { name: movePluginPanelLabel("Context witness", "First", false), exact: true })).toBeVisible();
    await page.getByRole("button", { name: panelCloseName(contextPaneLabel(SECTION_LABELS.chats)), exact: true }).click();
    const sheet = await openSidecarSheet(page);
    await expect(sheet.getByText("First panel content", { exact: true })).toBeVisible();
    await expect(sheet.getByText("Second panel content", { exact: true })).toHaveCount(0);
    await expect(page.getByText("First panel content", { exact: true })).toHaveCount(1);
    await sheet.getByRole("button", { name: movePluginPanelLabel("Context witness", "First", false), exact: true }).click();
    await expect(sheet).toHaveCount(0);
    await expect(context.getByText("First panel content", { exact: true })).toBeVisible();
    await expect(context.getByText("Second panel content", { exact: true })).toBeVisible();
    await expect(context.getByRole("button", { name: "Context witness: First", exact: true })).toBeFocused();
  });

  test("the sidecar sheet draws the sticky dialog header, with its title and Close inside it", async ({ corpus, page, mount }) => {
    await using root = await createCorpusHarness(undefined, { pluginSpawn: spawn });
    const { room } = await preparePanels(root, page, corpus);
    await mount<typeof PluginHideFocusStory>("tests/client/features/plugin/components/_hide-focus-stories/PluginHideFocusStory", { chatId: room.id });
    await page.getByRole("button", { name: contextToggleLabel(true), exact: true }).click();
    await page.getByRole("tab", { name: CHAT_PLUGINS_TAB_LABEL, exact: true }).click();
    await page
      .getByRole("region", { name: CHAT_PLUGINS_TAB_LABEL, exact: true })
      .getByRole("button", { name: movePluginPanelLabel("Context witness", "First", true), exact: true })
      .click();
    await page.getByRole("button", { name: panelCloseName(contextPaneLabel(SECTION_LABELS.chats)), exact: true }).click();
    const sheet = await openSidecarSheet(page);
    const header = sheet.locator('[data-slot="dialog-header"]');
    await expect(header).toHaveCSS("position", "sticky");
    await expect(header).toHaveCSS("z-index", TOKENS["z.raised"].value);
    await expect(header.getByText(SIDECAR_PANELS_LABEL, { exact: true })).toBeVisible();
    await header.getByRole("button", { name: DIALOG_VERBS.close, exact: true }).click();
    await expect(sheet).toHaveCount(0);
  });

  test("the sidecar door in Message tools wears a different glyph than the Plugin actions button", async ({ corpus, page, mount }) => {
    await using root = await createCorpusHarness(undefined, { pluginSpawn: spawn });
    const { room } = await preparePanels(root, page, corpus);
    await mount<typeof PluginHideFocusStory>("tests/client/features/plugin/components/_hide-focus-stories/PluginHideFocusStory", { chatId: room.id });
    await page.getByRole("button", { name: contextToggleLabel(true), exact: true }).click();
    await page.getByRole("tab", { name: CHAT_PLUGINS_TAB_LABEL, exact: true }).click();
    await page
      .getByRole("region", { name: CHAT_PLUGINS_TAB_LABEL, exact: true })
      .getByRole("button", { name: movePluginPanelLabel("Context witness", "First", true), exact: true })
      .click();
    await page.getByRole("button", { name: panelCloseName(contextPaneLabel(SECTION_LABELS.chats)), exact: true }).click();
    const glyphs = (locator: Locator): Promise<string[]> =>
      locator.locator("svg").evaluateAll((svgs) => svgs.map((svg) => Array.from(svg.classList).find((token) => token.startsWith("lucide-")) ?? ""));
    const actions = await glyphs(page.getByRole("button", { name: PLUGIN_ACTIONS_NAME, exact: true }));
    await page.getByRole("button", { name: MESSAGE_TOOLS_LABEL, exact: true }).click();
    const door = page.getByRole("menuitem", { name: SIDECAR_PANELS_LABEL, exact: true });
    await expect(door).toBeVisible();
    const sidecar = await glyphs(door);
    expect(actions.length).toBeGreaterThan(0);
    expect(sidecar.length).toBeGreaterThan(0);
    expect(sidecar.some((glyph) => !actions.includes(glyph))).toBe(true);
  });
});
