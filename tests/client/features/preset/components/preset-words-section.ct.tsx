// @subject packages/client/src/components/words-section.tsx
// The preset deck's Words section on a real Chat connection: an attached list shows its effect, a name the library no longer
// holds says so in its own text and danger tone, typed text never attaches a list, a suggestion does and saves, the preset's
// own phrases show their effect and warn where a ban can wreck replies, a slop list the library lacks says so with the list one press away, and a metered
// service keeps the section with one line saying none of it is used there.

import { OPENAI_PROVIDER_ID, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { DEFAULT_PROMPT_CONFIG } from "@orb/contracts/preset";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { WORD_EFFECT_BAN } from "@orb/contracts/word-lists";
import type { PresetId, UserConnectionId } from "@orb/kit/ids";
import { boxOf, setRootFontScale } from "@orb/testkit/browser/spec";
import { channelName, routeTrpc, serveCorpusProcedures, trpcError } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Locator, Page, PlaywrightTestArgs } from "@playwright/test";
import { PRESET_EDITOR_VIEW_LABELS } from "#client/features/preset/lib/preset-names.ts";
import {
  WORDS_EXTRAS_ADD_NAME,
  WORDS_METERED_NOTE,
  WORDS_MISSING_NOTE,
  WORDS_OPEN_LIBRARY_NAME,
  WORDS_SLOP_HINT,
  WORDS_SLOP_NAME,
  wordsListCreateName,
  wordsSlopMissingTitle,
} from "#client/lib/word-lists-names.ts";
import { wordRiskLine } from "#client/lib/word-risk.ts";
import { wordEffectText } from "#client/lib/word-vocabulary.ts";
import { hintTriggerName } from "#ui/primitives/hint-trigger/hint-trigger-names.ts";
import { forwardUserEvent } from "../../../components/_forward-user-event.ts";
import type { PresetActionGroupsStory } from "./_preset-action-groups-stories.tsx";

const STORY = "tests/client/features/preset/components/_preset-action-groups-stories/PresetActionGroupsStory";
const PROCEDURES = [
  "settings.getUserSettings",
  "sessions.me",
  "preset.get",
  "preset.list",
  "preset.update",
  "preset.resolveEffective",
  "connection.resolveChatCapability",
  "connection.list",
  "wordLists.list",
  "wordLists.status",
  "wordLists.create",
] as const;
const WIDTH = 1280;
const PUSHED = -40;
const HELD = "Never";
const OFFERED = "Softer";
const GONE = "Renamed away";
const OWN_PHRASE = "ozone";
const RISKY_PHRASE = "because";
// Rounding of two fractional boxes.
const EDGE_SLACK = 0.5;

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;

/** A library with a ban list and a push-down list, and a preset that attaches the ban list and a name the library lacks,
 *  with one phrase of its own. */
async function seedWords(caller: Caller): Promise<PresetId> {
  await caller.wordLists.create({ name: HELD, effect: WORD_EFFECT_BAN, entries: ["a testament to"] });
  await caller.wordLists.create({ name: OFFERED, effect: PUSHED, entries: ["delve"] });
  const preset = await caller.preset.create({
    name: "Words",
    kind: "generation",
    config: { ...DEFAULT_PROMPT_CONFIG, params: { wordLists: [HELD, GONE], wordExtras: [{ phrase: OWN_PHRASE, effect: PUSHED }] } },
  });
  return preset.id;
}

/** A local vLLM server, which takes word bias and banned phrases, and OpenAI's gpt-4o, a metered service. */
async function seedConnections(caller: Caller): Promise<{ readonly local: UserConnectionId; readonly hosted: UserConnectionId }> {
  const local = await caller.connection.create({
    providerId: VLLM_PROVIDER_ID,
    credentialId: null,
    baseUrl: "http://127.0.0.1:8080/v1",
    model: "words-model",
    label: "Local server",
  });
  const credential = await caller.credentials.add({ provider: OPENAI_PROVIDER_ID, key: "synthetic-words-key" });
  const hosted = await caller.connection.create({
    providerId: OPENAI_PROVIDER_ID,
    credentialId: credential.id,
    baseUrl: null,
    model: "gpt-4o",
    label: "gpt-4o",
  });
  return { local: local.id, hosted: hosted.id };
}

/** Serve the reads, and hand the page the library's next change from the server, as the app root's user bus would. */
async function serveWithLibraryBus(page: Page, root: ServerTestHarness, caller: Caller, cleanup: AsyncDisposableStack): Promise<void> {
  await routeTrpc(page, {
    ...serveCorpusProcedures(caller, PROCEDURES),
    "stream.attach": ({ ref }) => (ref.channel === "user" ? null : trpcError({ code: "NOT_FOUND" })),
    "stream.detach": ({ ref }) => (ref.channel === "user" ? null : trpcError({ code: "NOT_FOUND" })),
  });
  await forwardUserEvent(page, root, "wordListsChanged", cleanup);
}

/** Bind the Chat role and prove the precondition the section rests on: the model takes word bias, which both rows here do. */
async function bindChat(caller: Caller, connectionId: UserConnectionId): Promise<void> {
  await caller.connection.setBinding({ task: "chat", connectionId });
  const view = await caller.connection.resolveChatCapability();
  if (view.capability.kind !== "generation") {
    throw new Error("the Chat connection resolved no generation model");
  }
  const { sampling } = view.capability.generation;
  expect(sampling.logitBias).toBe(true);
}

async function openWords(page: Page, mount: PlaywrightTestArgs["mount"], presetId: PresetId, bus = false): Promise<Locator> {
  await mount<typeof PresetActionGroupsStory>(STORY, { width: WIDTH, appearance: appearanceSettingsSchema.parse({}), subject: "editor", presetId, bus });
  await page.getByRole("tab", { name: PRESET_EDITOR_VIEW_LABELS.params, exact: true }).click();
  const section = page.locator('[data-slot="preset-words"]');
  await expect(section).toBeVisible();
  return section;
}

const chip = (section: Locator, name: string): Locator => section.locator('[data-slot="combobox-chip"]').filter({ hasText: name });

test.describe("desktop", () => {
  test.use({ viewport: { width: WIDTH, height: 900 } });

  test("attached lists say their effect, a missing one says so, and only a suggestion attaches", async ({ mount, page }) => {
    await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
    const caller = await root.internalCallerFor(root.ownerId);
    const presetId = await seedWords(caller);
    const { local } = await seedConnections(caller);
    await bindChat(caller, local);
    await using cleanup = new AsyncDisposableStack();
    await serveWithLibraryBus(page, root, caller, cleanup);
    const section = await openWords(page, mount, presetId, true);

    await expect(chip(section, HELD).locator('[data-slot="combobox-chip-description"]')).toHaveText(wordEffectText(WORD_EFFECT_BAN));
    await expect(chip(section, HELD)).not.toHaveAttribute("data-tone");
    await expect(chip(section, GONE).locator('[data-slot="combobox-chip-description"]')).toHaveText(WORDS_MISSING_NOTE);
    await expect(chip(section, GONE)).toHaveAttribute("data-tone", "destructive");
    await expect(section.locator('[data-slot="list-row-content"]').filter({ hasText: OWN_PHRASE })).toContainText(wordEffectText(PUSHED));
    await expect(section.getByText(WORDS_METERED_NOTE, { exact: true })).toHaveCount(0);

    const input = section.locator('[data-slot="combobox-input"]');
    await input.fill("Typo");
    await input.press("Enter");
    await expect(section.locator('[data-slot="combobox-chip"]')).toHaveCount(2);
    await input.fill(OFFERED.slice(0, 3));
    await input.press("ArrowDown");
    await input.press("Enter");
    await expect(chip(section, OFFERED)).toBeVisible();
    await expect.poll(async () => (await caller.preset.get({ id: presetId })).config.params.wordLists).toEqual([HELD, GONE, OFFERED]);

    // A missing attached list offers the create the slop list's does: the list is made under that name.
    await section.getByRole("button", { name: wordsListCreateName(GONE), exact: true }).click();
    await expect.poll(async () => (await caller.wordLists.list()).map((list) => list.name)).toContain(GONE);
    await expect(chip(section, GONE)).not.toHaveAttribute("data-tone");
  });

  test("a slop list the library lacks says so off a proxy, with one create door for its name, which makes the list", async ({ mount, page }) => {
    await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
    const caller = await root.internalCallerFor(root.ownerId);
    const slopName = "flashnext";
    const preset = await caller.preset.create({
      name: "Slop by name",
      kind: "generation",
      // The name is attached too, as after the list was deleted: one name, one create door.
      config: { ...DEFAULT_PROMPT_CONFIG, params: { slopList: slopName, wordLists: [slopName] } },
    });
    const { local } = await seedConnections(caller);
    await bindChat(caller, local);
    await using cleanup = new AsyncDisposableStack();
    await serveWithLibraryBus(page, root, caller, cleanup);
    const section = await openWords(page, mount, preset.id, true);

    const note = section.getByText(wordsSlopMissingTitle(slopName), { exact: true });
    await expect(note).toBeVisible();
    // Off a proxy the slop list is Orbweaver's to push down, so its hint keeps the names rule.
    await expect(section.getByRole("button", { name: hintTriggerName(WORDS_SLOP_NAME), exact: true })).toHaveAccessibleDescription(WORDS_SLOP_HINT);
    await expect(section.getByRole("button", { name: wordsListCreateName(slopName), exact: true })).toHaveCount(1);
    await expect(section.getByRole("button", { name: WORDS_OPEN_LIBRARY_NAME, exact: true })).toHaveCount(0);
    await section.getByRole("button", { name: wordsListCreateName(slopName), exact: true }).click();
    await expect.poll(async () => (await caller.wordLists.list()).map((list) => list.name)).toEqual([slopName]);
    await expect(note).toHaveCount(0);
    // The preset still names the list; nothing was renamed or dropped to make the note go.
    expect((await caller.preset.get({ id: preset.id })).config.params.slopList).toBe(slopName);
  });

  test("on a metered service the section stays and one line says none of it is used there", async ({ mount, page }) => {
    await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
    const caller = await root.internalCallerFor(root.ownerId);
    const presetId = await seedWords(caller);
    const { hosted } = await seedConnections(caller);
    await bindChat(caller, hosted);
    await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
    const section = await openWords(page, mount, presetId);
    await expect(section.getByText(WORDS_METERED_NOTE, { exact: true })).toBeVisible();
    await expect(chip(section, HELD)).toBeVisible();
  });
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  for (const factor of [1, 3]) {
    test(`at ${String(factor * 100)}% text the attach field and the add button stay inside the section`, async ({ mount, page }) => {
      await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
      const caller = await root.internalCallerFor(root.ownerId);
      const presetId = await seedWords(caller);
      const { local } = await seedConnections(caller);
      await bindChat(caller, local);
      await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
      const section = await openWords(page, mount, presetId);
      await setRootFontScale(page, channelName("fontScale"), factor);
      const fence = await boxOf(section);
      for (const part of [section.locator('[data-slot="combobox-input"]'), section.getByRole("button", { name: WORDS_EXTRAS_ADD_NAME, exact: true })]) {
        await part.scrollIntoViewIfNeeded();
        const box = await boxOf(part);
        expect(box.x).toBeGreaterThanOrEqual(fence.x - EDGE_SLACK);
        expect(box.x + box.width).toBeLessThanOrEqual(fence.x + fence.width + EDGE_SLACK);
      }
    });
  }
});

test.describe("risky phrases", () => {
  test.use({ viewport: { width: WIDTH, height: 900 } });

  test("the preset's own ban on a very common word says why it can wreck replies, and an ordinary phrase says nothing of it", async ({ mount, page }) => {
    await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
    const caller = await root.internalCallerFor(root.ownerId);
    const preset = await caller.preset.create({
      name: "Risky words",
      kind: "generation",
      config: {
        ...DEFAULT_PROMPT_CONFIG,
        params: {
          wordExtras: [
            { phrase: RISKY_PHRASE, effect: WORD_EFFECT_BAN },
            { phrase: OWN_PHRASE, effect: WORD_EFFECT_BAN },
          ],
        },
      },
    });
    const { local } = await seedConnections(caller);
    await bindChat(caller, local);
    await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
    const section = await openWords(page, mount, preset.id);

    const rows = section.locator('[data-slot="list-row-content"]');
    await expect(rows.filter({ hasText: RISKY_PHRASE })).toContainText(wordRiskLine("common", WORD_EFFECT_BAN));
    // The control: the ordinary phrase's row is drawn with its effect and warns of nothing.
    const ordinary = rows.filter({ hasText: OWN_PHRASE });
    await expect(ordinary).toContainText(wordEffectText(WORD_EFFECT_BAN));
    await expect(ordinary).not.toContainText(wordRiskLine("common", WORD_EFFECT_BAN));
  });
});

test.describe("risky phrases at phone width", () => {
  test.use({ viewport: { width: 430, height: 900 } });

  test("the preset's own risky ban wraps its reason instead of cutting it off", async ({ mount, page }) => {
    await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
    const caller = await root.internalCallerFor(root.ownerId);
    const preset = await caller.preset.create({
      name: "Risky words",
      kind: "generation",
      config: { ...DEFAULT_PROMPT_CONFIG, params: { wordExtras: [{ phrase: RISKY_PHRASE, effect: WORD_EFFECT_BAN }] } },
    });
    const { local } = await seedConnections(caller);
    await bindChat(caller, local);
    await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
    const section = await openWords(page, mount, preset.id);

    const reason = section.locator('[data-slot="list-row-content"]').filter({ hasText: RISKY_PHRASE }).locator('[data-slot="list-row-subtitle"]');
    await expect(reason).toContainText(wordRiskLine("common", WORD_EFFECT_BAN));
    const clippedAcross = await reason.evaluate((node) => node.scrollWidth > node.clientWidth + 1);
    expect(clippedAcross).toBe(false);
  });
});
