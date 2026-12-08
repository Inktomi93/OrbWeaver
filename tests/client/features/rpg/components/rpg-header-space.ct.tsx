import { CHAT_PLUGINS_TAB_LABEL, contextToggleLabel } from "@orb/client/lib";
import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { rpgTrackerDefSchema } from "@orb/contracts/rpg";
import { DEFAULT_APPEARANCE_SETTINGS, DEFAULT_USER_SETTINGS } from "@orb/contracts/settings";
import type { ChatId } from "@orb/kit/ids";
import { resolvedLength, seedShellState } from "@orb/testkit/browser/spec";
import { createShellAmbientReads, ROOM_PROCEDURES, routeTrpc, SECTION_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { CORPUS_PROVIDER_ENDPOINT, CORPUS_TEXT_MODEL, createCorpusHarness, seedRpgGame } from "@orb/testkit/node/composed";
import { TOKENS } from "@orb/ui/tokens";
import { RPG_READ_ONLY_LABEL } from "#client/features/rpg/lib/rpg-names.ts";
import type { RpgRoomStory } from "./_own-key-panels-stories.tsx";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

const STORY = "tests/client/features/rpg/components/_own-key-panels-stories/RpgRoomStory";
const TRACKER = rpgTrackerDefSchema.parse({ key: "resolve", label: "Resolve", shape: "meter", write: "delta", subject: "actor", max: 10, pinned: true });
const VALUE = 3;

type Root = Awaited<ReturnType<typeof createCorpusHarness>>;

async function prepareRoom(root: Root, populated: boolean): Promise<ChatId> {
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.settings.updateUserSettingsSection({ section: "appearance", patch: DEFAULT_APPEARANCE_SETTINGS });
  await caller.settings.updateUserSettingsSection({ section: "theme", patch: DEFAULT_USER_SETTINGS.theme });
  await caller.settings.updateUserSettingsSection({ section: "profile", patch: DEFAULT_USER_SETTINGS.profile });
  const chatId = (await caller.chat.startChat({ characterIds: [], opening: "none" })).chat.id;
  await seedRpgGame(root, { principal: await root.principalFor(root.ownerId), chatId, mode: "lite", ruleset: "d20" });
  const config = await caller.rpg.getConfigView({ chatId });
  await caller.rpg.updateConfig({ chatId, patch: { dateMode: "structured", trackers: [...config.trackers, TRACKER] } });
  expect(
    await caller.rpg.patchActor({
      chatId,
      targetRef: { kind: "user", userId: root.ownerId },
      ops: [{ op: "setTracker", key: TRACKER.key, value: { value: VALUE } }],
    }),
  ).toEqual({ ok: true });
  expect(
    await caller.rpg.editSnapshot({
      chatId,
      patch: populated
        ? { location: "The observatory", clock: { day: 4, hour: 12, minute: 30 }, weather: { type: "rain", label: "Steady rain" } }
        : { location: "", calendarDate: null, clock: null, weather: null },
    }),
  ).toEqual({ ok: true });
  return chatId;
}

for (const populated of [false, true]) {
  test(`${populated ? "populated" : "unset"} ambient keeps its clock and cues while Plugins owns the phone Context`, async ({ corpus, mount, page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await using root = await createCorpusHarness();
    const chatId = await prepareRoom(root, populated);
    const caller = await root.internalCallerFor(root.ownerId);
    await seedShellState(page, { activeSection: "chats", panelOverrides: { chats: { list: "collapsed", context: "collapsed" } } });
    await routeTrpc(page, {
      ...createShellAmbientReads(corpus, root.ownerId),
      ...serveCorpusProcedures(caller, [
        ...SECTION_PROCEDURES,
        ...ROOM_PROCEDURES,
        "rpg.getGame",
        "rpg.getTrackerView",
        "rpg.revealHidden",
        "rpg.listTurnToolCalls",
      ]),
    });
    await mount<typeof RpgRoomStory>(STORY, { chatId });
    await page.getByRole("button", { name: contextToggleLabel(true), exact: true }).click();
    const header = page.locator('[data-slot="rpg-takeover-header"]');
    const stone = header.locator('[data-slot="waystone"]');
    await expect(header).toBeVisible();
    const freshness = header.locator('[data-slot="rpg-freshness"]');
    // The populated ambient carries a clock, so its when-line must render before and after the tab switch.
    const clockLine = header.locator('[data-slot="rpg-band-when-state"]');
    await expect(clockLine).toHaveCount(populated ? 1 : 0);
    const recordedClock = await clockLine.allTextContents();
    // The room has no model connection, so the tracker view reports read-only and the header must show the badge.
    const tracker = await caller.rpg.getTrackerView({ chatId });
    expect(tracker.trackersReadOnly).toBe(true);
    const readOnly = header.getByText(RPG_READ_ONLY_LABEL, { exact: true });
    await expect(readOnly).toHaveCount(1);
    // A read-only room delivers no state, so the Read-only pill is its one cue and the freshness pill stays out.
    await expect(freshness).toHaveCount(0);
    await page.getByRole("tab", { name: CHAT_PLUGINS_TAB_LABEL, exact: true }).click();
    await expect(page.getByRole("tab", { name: CHAT_PLUGINS_TAB_LABEL, exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(clockLine).toHaveText(recordedClock);
    await expect(freshness).toHaveCount(0);
    await expect(readOnly).toHaveCount(1);
    const size = await resolvedLength(page, populated ? `var(${TOKENS["size.meter-hero"].cssVar})` : `var(${TOKENS["size.meter-sm"].cssVar})`);
    await expect.poll(async () => (await stone.boundingBox())?.height).toBe(size);
    await expect(header).toContainText(populated ? "The observatory" : "No ambient set");
    expect(tracker.trackerOrbs).toContainEqual(expect.objectContaining({ key: TRACKER.key, value: VALUE, max: TRACKER.max }));
    const satellite = header.locator('[data-slot="rpg-band-satellites"]');
    await expect(satellite).toContainText(`${TRACKER.label} ${VALUE}/${TRACKER.max}`);
  });
}

test("a room whose model writes state shows the freshness cue, not Read-only, while Plugins owns the phone Context", async ({ corpus, mount, page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await using root = await createCorpusHarness();
  const chatId = await prepareRoom(root, true);
  const principal = await root.principalFor(root.ownerId);
  const writer = await root.services.connection.create({
    principal,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, output: {}, tools: { parallel: true, silencesProse: false, requiredChoice: true } },
      server: { detectServer: false },
    },
  });
  await root.services.connection.setBinding({ principal, task: "chat", connectionId: writer.id });
  const caller = await root.internalCallerFor(root.ownerId);
  expect((await caller.rpg.getTrackerView({ chatId })).trackersReadOnly).toBe(false);
  expect((await caller.rpg.getGame({ chatId })).effectiveDelivery.path).not.toBe("none");
  await seedShellState(page, { activeSection: "chats", panelOverrides: { chats: { list: "collapsed", context: "collapsed" } } });
  await routeTrpc(page, {
    ...createShellAmbientReads(corpus, root.ownerId),
    ...serveCorpusProcedures(caller, [
      ...SECTION_PROCEDURES,
      ...ROOM_PROCEDURES,
      "rpg.getGame",
      "rpg.getTrackerView",
      "rpg.revealHidden",
      "rpg.listTurnToolCalls",
    ]),
  });
  await mount<typeof RpgRoomStory>(STORY, { chatId });
  await page.getByRole("button", { name: contextToggleLabel(true), exact: true }).click();
  const header = page.locator('[data-slot="rpg-takeover-header"]');
  await expect(header).toBeVisible();
  const freshness = header.locator('[data-slot="rpg-freshness"]');
  const readOnly = header.getByText(RPG_READ_ONLY_LABEL, { exact: true });
  await expect(freshness).toHaveCount(1);
  await expect(readOnly).toHaveCount(0);
  const recordedCue = await freshness.allTextContents();
  await page.getByRole("tab", { name: CHAT_PLUGINS_TAB_LABEL, exact: true }).click();
  await expect(page.getByRole("tab", { name: CHAT_PLUGINS_TAB_LABEL, exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(freshness).toHaveText(recordedCue);
  await expect(readOnly).toHaveCount(0);
});
