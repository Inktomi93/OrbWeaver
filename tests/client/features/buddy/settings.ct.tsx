// The familiar's settings (D60, D362, D366), a group in Settings the Den's pane opens, through the production app root over a real root, with the familiar's model scripted
// at the HTTP edge. Each control is proven against the server fact it moves, read back through the user's own caller: the
// memory list (a waiting fact reads apart from a kept one; Keep keeps it, Forget deletes it), the memory switch, the familiar's
// own switch and the off state it leaves, the context size and its clamp, the grants editor, the hatch form's grants, and the
// deletes of a session and of the familiar, each behind a confirm that Cancel leaves undone.
// @subject packages/client/src/features/buddy/lib/familiar-group.tsx

import { spawn } from "node:child_process";
import { connectionSummary, DIALOG_VERBS, deleteConfirmTitle, ROW_DELETE_NAME, rowActionsName, settingGloss } from "@orb/client/lib";
import { configSettingLabel, configSubcategory } from "@orb/client/state";
import type { BuddyMemoryKind } from "@orb/contracts/buddy";
import type { AgentAction } from "@orb/contracts/identity";
import { AGENT_ACTIONS } from "@orb/contracts/identity";
import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import type { UserConnectionId } from "@orb/kit/ids";
import { MS_PER_DAY } from "@orb/kit/time";
import type { TrpcRecorder } from "@orb/testkit/ct";
import { serveCorpusProcedures, trpcError } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { finiteReplies, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import type { createServerHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusHarness,
  createCorpusProviderExecution,
  SECRET_BOX_TEST_KEY,
  WORKLOAD_DEADLINE_MS,
} from "@orb/testkit/node/composed";
import type { Locator, Page } from "@playwright/test";
import { z } from "zod";
import {
  BUDDY_DELETE_ACTION,
  BUDDY_DELETE_CONFIRM_LABEL,
  BUDDY_DELETE_CONFIRM_TITLE,
  BUDDY_DELETE_DESCRIPTION,
  BUDDY_GRANT_WORDS,
  BUDDY_OFF_TITLE,
  BUDDY_ON_DESCRIPTION,
  BUDDY_ON_LABEL,
  BUDDY_TURN_ON_LABEL,
  CONTEXT_SIZE_DEFAULT,
  CONTEXT_SIZE_NAME,
  CONTEXT_SIZE_NOTE,
  contextSizeReadout,
  DEN_HATCH_ACTION,
  DEN_HATCH_TITLE,
  DEN_LIST_HATCH_ACTION,
  DEN_MEMORIES_TAB,
  DEN_NEW_SESSION_ACTION,
  DEN_NO_SESSION_TITLE,
  DEN_OPEN_SETTINGS,
  DEN_PRESET_DEFAULTS_LABEL,
  DEN_PRESET_SAME_AS_CHAT_LABEL,
  DEN_SECTION_LABEL,
  FAMILIAR_SETTINGS_GROUP_LABEL,
  GRANTS_NOTE,
  GRANTS_SAVE,
  GRANTS_SAVE_NOTE,
  HATCH_SOUL_LABEL,
  MEMORY_EMPTY_DESCRIPTION,
  MEMORY_EMPTY_TITLE,
  MEMORY_KIND_WORDS,
  MEMORY_LIST_NAME,
  MEMORY_OFF_LINE,
  MEMORY_ON_LABEL,
  memoryForgetName,
  memoryKeepName,
  memoryStanding,
} from "#client/features/buddy/lib/buddy-copy.ts";
import { configGroupRegionName } from "#client/features/config/lib/config-copy.ts";
import { AUTOSAVE_SAVED_TEXT } from "#client/forms/editor/autosave-status-names.ts";
import { PRIMARY_NAV_NAME } from "#client/lib/rail-names.ts";
import { hintTriggerName } from "#ui/primitives/hint-trigger/hint-trigger-names.ts";
import type { CorpusPlayback } from "./_buddy-world.ts";
import { DEN_PROCEDURES, denViewport, serveDenDoors, sessionRow, showFamiliarPane, USAGE } from "./_buddy-world.ts";
import { hatchThroughPopup, openHatchChoices, openHatchPopup } from "./_hatch-drive.ts";
import type { DenStory } from "./_shell-stories.tsx";

type CorpusProviderCompletion = NonNullable<ReturnType<NonNullable<Parameters<typeof createCorpusProviderExecution>[0]["completion"]>>>;
type Harness = Awaited<ReturnType<typeof createServerHarness>>;
type Caller = Awaited<ReturnType<Harness["internalCallerFor"]>>;

const STORY = "tests/client/features/buddy/_shell-stories/DenStory";
const WIDTH = 1280;
const MODEL_WINDOW = 32_000;
const SMALLER_SIZE = 4000;
const SESSION = "dice";
const OTHER_SESSION = "clock";
const BUILD_GRANTS = ["workspace-write", "build", "test-run"] as const satisfies readonly AgentAction[];
const PREFERENCE = { kind: "preference", text: "Prefers dark themes for every plugin." } as const satisfies {
  readonly kind: BuddyMemoryKind;
  readonly text: string;
};
const PROJECT = { kind: "project", text: "Is building a weather note plugin." } as const satisfies { readonly kind: BuddyMemoryKind; readonly text: string };
const PROCEDURES = [
  ...DEN_PROCEDURES,
  "preset.list",
  "buddy.hatch",
  "buddy.hatchModels",
  "buddy.feed",
  "buddy.deleteSession",
  "buddy.delete",
  "buddy.setOn",
  "buddy.setContextSize",
  "buddy.keepMemory",
  "buddy.forgetMemory",
  "buddy.setMemoryOn",
] as const;
const REGIMES = [
  { name: "desktop", width: WIDTH, viewport: { width: 1280, height: 900 } },
  { name: "phone", width: 342, viewport: { width: 390, height: 844 } },
] as const;

// The familiar's own preset picker, named by the same catalog leaf the Den's surface reads, never a copied string.
const FAMILIAR_PRESET = configSettingLabel(configSubcategory(CONFIG_CATALOG.buddy, "model"), "preset");
const LOOP_DEFAULTS = DEN_PRESET_DEFAULTS_LABEL;
const SAME_AS_CHAT = DEN_PRESET_SAME_AS_CHAT_LABEL;
const NAMED_PRESET = "Terse";

test.use({ viewport: { width: 1280, height: 900 } });

const choiceSchema = z.object({ ["tool_choice"]: z.union([z.string(), z.object({ function: z.object({ name: z.string() }) })]).optional() });

// The tool a structured request forces, or `null` for a free turn.
function forcedToolOf(body: string | undefined): string | null {
  const choice = choiceSchema.parse(JSON.parse(body ?? "{}")).tool_choice;
  return choice === undefined || typeof choice === "string" ? null : choice.function.name;
}

/** A structured-output answer: the payload rides the vehicle the request planned, a forced tool call or the JSON text. */
interface Payload {
  readonly payload: string;
}
type Scripted = CorpusProviderCompletion | Payload;
const reply = (text: string): CorpusProviderCompletion => ({ text, toolCalls: [], usage: USAGE });
const facts = (list: readonly { readonly kind: BuddyMemoryKind; readonly text: string }[]): Payload => ({ payload: JSON.stringify({ facts: list }) });

/** A root with the familiar switched on, its model scripted at the HTTP edge by `take`. */
async function buddyCorpusHarness(take: () => Scripted): Promise<Harness> {
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: (body) => {
      const next = take();
      if (!("payload" in next)) {
        return next;
      }
      const forced = forcedToolOf(body);
      return forced === null ? reply(next.payload) : { text: "", toolCalls: [{ name: forced, argumentsJson: next.payload }], usage: USAGE };
    },
  });
  await using construction = new AsyncDisposableStack();
  // The corpus root, so the app shell the Den mounts in reads the corpus owner's own world.
  const root = construction.use(
    await createCorpusHarness(undefined, {
      pluginSpawn: spawn,
      providerFetch: provider.execute,
      startJobs: false,
      secretBoxKey: SECRET_BOX_TEST_KEY,
      networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
    }),
  );
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  construction.move();
  return root;
}

/** One of the caller's own generation connections at the corpus endpoint whose model makes tool calls. */
async function toolModel(caller: Caller): Promise<{ readonly id: UserConnectionId; readonly summary: string }> {
  const connection = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    label: "Builder",
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: MODEL_WINDOW }, tools: { parallel: false } },
      server: { detectServer: false },
    },
  });
  return { id: connection.id, summary: connectionSummary(connection) };
}

/** One user of the root; `hatched` also hatches the familiar and grants its build actions. */
async function buddyUser(root: Harness, hatched: boolean): Promise<Caller> {
  const caller = await root.internalCallerFor(root.ownerId);
  if (hatched) {
    await caller.buddy.hatch({ grants: [...BUILD_GRANTS], connectionId: (await toolModel(caller)).id });
  }
  return caller;
}

async function runBuild(root: Harness, workloadId: Parameters<NonNullable<Harness["runAdmittedWorkload"]>>[0]): Promise<void> {
  if (root.runAdmittedWorkload === undefined) {
    throw new Error("the harness owns workload execution only with startJobs: false");
  }
  await root.runAdmittedWorkload(workloadId, AbortSignal.timeout(WORKLOAD_DEADLINE_MS));
}

/** Two finished builds and an idle wait, so the familiar draws `PREFERENCE` and `PROJECT` from the session: the production path
 *  that writes a waiting fact. The wait is a day, well past the familiar's idle gate and well inside the window a fact lives. */
async function drawFacts(root: Harness, caller: Caller): Promise<void> {
  await caller.buddy.setMemoryOn({ on: true });
  const session = await caller.buddy.startSession({ name: SESSION });
  await runBuild(root, (await caller.buddy.send({ sessionId: session.id, text: "Make a weather note." })).id);
  await runBuild(root, (await caller.buddy.send({ sessionId: session.id, text: "Make it dark, I like dark themes." })).id);
  root.timers.advance(MS_PER_DAY);
  await root.settleBackground();
}

async function serveDen(shell: { readonly page: Page; readonly corpus: CorpusPlayback }, caller: Caller): Promise<TrpcRecorder> {
  return await serveDenDoors(shell, caller, PROCEDURES);
}

// The familiar's settings are a group in Settings, which the familiar's pane opens.
const openFamiliarSettings = async (page: Page): Promise<void> => {
  await page.getByRole("button", { name: DEN_OPEN_SETTINGS, exact: true }).first().click();
};

// The familiar's group in Settings, apart from the Settings list that names its sections.
const familiarSettings = (page: Page): Locator => page.getByRole("region", { name: configGroupRegionName(FAMILIAR_SETTINGS_GROUP_LABEL), exact: true });

// What the familiar remembers is its pane's Memories tab; only the memory switch is a setting.
const openMemories = async (page: Page): Promise<void> => {
  await page.locator('[data-slot="context-bracket"]').getByRole("tab", { name: DEN_MEMORIES_TAB, exact: true }).click();
};

// Back to the Den from Settings, by its rail entry.
const backToDen = async (page: Page): Promise<void> => {
  await page.getByRole("navigation", { name: PRIMARY_NAV_NAME, exact: true }).getByRole("button", { name: DEN_SECTION_LABEL, exact: true }).click();
};

/** Pick `option` from the familiar's preset picker: the list is scoped to its own trigger's name, and the pick waits
 *  for the list to close, so a closed popup still in its exit cannot answer the next pick. */
async function pickPreset(page: Page, option: string): Promise<void> {
  const list = page.getByRole("listbox", { name: FAMILIAR_PRESET, exact: true });
  await page.getByRole("combobox", { name: FAMILIAR_PRESET, exact: true }).click();
  await expect(list).toBeVisible();
  await list.getByRole("option", { name: option, exact: true }).click();
  await expect(list).toHaveCount(0);
}

test("the memory list shows a waiting fact apart from a kept one, Keep keeps it and Forget deletes it", async ({ corpus, mount, page }) => {
  using replies = finiteReplies<Scripted>("settings-memories", [reply("Made the weather note."), reply("Made it dark."), facts([PREFERENCE, PROJECT])]);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await buddyUser(root, true);
  await drawFacts(root, caller);
  const written = await caller.buddy.listMemories();
  const idOf = (kind: BuddyMemoryKind): (typeof written)[number] => {
    const found = written.find((memory) => memory.kind === kind);
    if (found === undefined) {
      throw new Error(`the extraction wrote no ${kind} fact`);
    }
    return found;
  };
  expect(written.map((memory) => memory.kept)).toStrictEqual([false, false]);
  await serveDen({ page, corpus }, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  await openMemories(page);

  const list = page.getByRole("list", { name: MEMORY_LIST_NAME, exact: true });
  await expect(list.getByRole("listitem")).toHaveCount(2);
  // Both wait for the user: each offers Keep, and says so.
  const preference = list.getByRole("listitem").filter({ hasText: PREFERENCE.text });
  const project = list.getByRole("listitem").filter({ hasText: PROJECT.text });
  await expect(preference.getByText(MEMORY_KIND_WORDS.preference, { exact: true })).toBeVisible();
  await expect(preference.getByText(memoryStanding(false, 0, ""), { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: memoryKeepName(PREFERENCE.text), exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: memoryKeepName(PROJECT.text), exact: true })).toBeVisible();

  // Keep: the fact reads as remembered and offers no Keep; the other still waits. The server holds it as kept.
  await page.getByRole("button", { name: memoryKeepName(PREFERENCE.text), exact: true }).click();
  await expect(page.getByRole("button", { name: memoryKeepName(PREFERENCE.text), exact: true })).toHaveCount(0);
  await expect(preference.getByText(memoryStanding(true, 0, ""), { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: memoryKeepName(PROJECT.text), exact: true })).toBeVisible();
  const afterKeep = await caller.buddy.listMemories();
  expect(afterKeep.find((memory) => memory.id === idOf("preference").id)?.kept).toBe(true);
  expect(afterKeep.find((memory) => memory.id === idOf("project").id)?.kept).toBe(false);

  // Forget needs no confirm: the row goes at once, the kept fact stays, and the server deleted the row.
  await page.getByRole("button", { name: memoryForgetName(PROJECT.text), exact: true }).click();
  await expect(project).toHaveCount(0);
  await expect(preference).toBeVisible();
  expect((await caller.buddy.listMemories()).map((memory) => memory.id)).toStrictEqual([idOf("preference").id]);
});

test("with nothing remembered the Memories tab is a taught empty state, not a blank", async ({ corpus, mount, page }) => {
  using replies = finiteReplies<Scripted>("settings-memories-empty", []);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await buddyUser(root, true);
  await caller.buddy.startSession({ name: SESSION });
  await serveDen({ page, corpus }, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  await openMemories(page);

  await expect(page.getByText(MEMORY_EMPTY_TITLE, { exact: true })).toBeVisible();
  await expect(page.getByRole("list", { name: MEMORY_LIST_NAME, exact: true })).toHaveCount(0);
});

test("an empty Memories tab promises facts only while memory is on", async ({ corpus, mount, page }) => {
  using replies = finiteReplies<Scripted>("settings-memories-empty-off", []);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await buddyUser(root, true);
  await caller.buddy.startSession({ name: SESSION });
  await serveDen({ page, corpus }, caller);

  await caller.buddy.setMemoryOn({ on: true });
  await denViewport(page, WIDTH);
  const on = await mount<typeof DenStory>(STORY, {});
  await openMemories(page);
  await expect(page.getByText(MEMORY_EMPTY_TITLE, { exact: true })).toBeVisible();
  await expect(page.getByText(MEMORY_EMPTY_DESCRIPTION, { exact: true })).toBeVisible();
  await on.unmount();

  // Off, nothing new is coming, so the off line is the whole story and the empty state adds no promise.
  await caller.buddy.setMemoryOn({ on: false });
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  await openMemories(page);
  await expect(page.getByText(MEMORY_OFF_LINE, { exact: true })).toBeVisible();
  await expect(page.getByText(MEMORY_EMPTY_TITLE, { exact: true })).toBeVisible();
  await expect(page.getByText(MEMORY_EMPTY_DESCRIPTION, { exact: true })).toHaveCount(0);
});

test("the memory switch turns the familiar's memory on and off", async ({ corpus, mount, page }) => {
  using replies = finiteReplies<Scripted>("settings-memory-switch", []);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await buddyUser(root, true);
  await caller.buddy.startSession({ name: SESSION });
  const before = (await caller.buddy.companion()).memoryOn;
  await serveDen({ page, corpus }, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  await openFamiliarSettings(page);

  const memory = page.getByRole("switch", { name: MEMORY_ON_LABEL, exact: true });
  await expect(memory).toBeChecked({ checked: before });
  await memory.click();
  await expect(memory).toBeChecked({ checked: !before });
  expect((await caller.buddy.companion()).memoryOn).toBe(!before);
  await memory.click();
  await expect(memory).toBeChecked({ checked: before });
  expect((await caller.buddy.companion()).memoryOn).toBe(before);
});

test("the familiar's switch turns it off, leaves the off state, and turns it back on", async ({ corpus, mount, page }) => {
  using replies = finiteReplies<Scripted>("settings-on-off", []);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await buddyUser(root, true);
  await caller.buddy.startSession({ name: SESSION });
  const calls = await serveDen({ page, corpus }, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  await openFamiliarSettings(page);

  const power = page.getByRole("switch", { name: BUDDY_ON_LABEL, exact: true });
  await expect(power).toBeChecked();
  const sessionReads = calls.count("buddy.listSessions");
  const statusReads = calls.count("buddy.status");
  await power.click();
  // Turned off, every familiar door but its switch refuses: the Settings group keeps that switch and the delete, and the
  // Den says it is off and lists no session.
  await expect.poll(async () => (await caller.buddy.status()).on).toBe(false);
  expect(await caller.buddy.status()).toMatchObject({ hatched: true, on: false });
  // Turning it off asks the one door that still answers and no other: the sessions read is refused while it is off, so
  // nothing asked it. The status read did run, so the switch's own refresh happened.
  await expect.poll(() => calls.count("buddy.status")).toBeGreaterThan(statusReads);
  expect(calls.count("buddy.listSessions")).toBe(sessionReads);
  // The off state's switch is named for what it does, so no switch there says the familiar is on beside a title that says off.
  await expect(page.getByRole("switch", { name: BUDDY_ON_LABEL, exact: true })).toHaveCount(0);
  const turnOn = page.getByRole("switch", { name: BUDDY_TURN_ON_LABEL, exact: true });
  await expect(turnOn).not.toBeChecked();
  await expect(familiarSettings(page).getByRole("button", { name: BUDDY_DELETE_ACTION, exact: true })).toBeVisible();
  await backToDen(page);
  await expect(page.getByRole("heading", { name: BUDDY_OFF_TITLE, exact: true })).toBeVisible();
  await expect(sessionRow(page, SESSION)).toHaveCount(0);
  expect(calls.count("buddy.listSessions")).toBe(sessionReads);

  await page.getByRole("main").getByRole("button", { name: DEN_OPEN_SETTINGS, exact: true }).click();
  await turnOn.click();
  await expect.poll(async () => (await caller.buddy.status()).on).toBe(true);
  await backToDen(page);
  await expect(sessionRow(page, SESSION)).toBeVisible();
  await expect(page.getByRole("heading", { name: BUDDY_OFF_TITLE, exact: true })).toHaveCount(0);
});

test("the context size saves what the user asked, shows the clamp past the model's window, and goes back to the window", async ({ corpus, mount, page }) => {
  using replies = finiteReplies<Scripted>("settings-context", []);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await buddyUser(root, true);
  await caller.buddy.startSession({ name: SESSION });
  await serveDen({ page, corpus }, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  await openFamiliarSettings(page);
  const size = page.getByRole("textbox", { name: CONTEXT_SIZE_NAME, exact: true });
  const used = page.locator('[data-slot="den-context-size"]').getByText(/^Using /u);

  // Control: before any ask the size is the window, nothing was requested, there is no way back to offer, and the line
  // comparing the size to the window stays quiet because they are the same number.
  expect(await caller.buddy.context({})).toMatchObject({ requested: null, size: MODEL_WINDOW, window: MODEL_WINDOW });
  await expect(page.getByRole("button", { name: CONTEXT_SIZE_DEFAULT, exact: true })).toHaveCount(0);
  await expect(used).toHaveCount(0);

  // A value saves when it is committed: there is no Save to press.
  await size.fill(String(SMALLER_SIZE));
  await size.press("Tab");
  await expect(page.getByRole("button", { name: CONTEXT_SIZE_DEFAULT, exact: true })).toBeVisible();
  await expect(used).toHaveText(contextSizeReadout(SMALLER_SIZE, MODEL_WINDOW) ?? "");
  // The receipt sits beside the field that saved, not in the pane's footer.
  await expect(page.locator('[data-slot="den-context-size"]').getByText(AUTOSAVE_SAVED_TEXT, { exact: true })).toBeVisible();
  expect(await caller.buddy.context({})).toMatchObject({ requested: SMALLER_SIZE, size: SMALLER_SIZE, clampReason: null });

  // Past the window the server clamps and says why; the page shows that reason, not its own.
  await size.fill(String(MODEL_WINDOW * 2));
  await size.press("Tab");
  await expect.poll(async () => (await caller.buddy.context({})).requested).toBe(MODEL_WINDOW * 2);
  const clamped = await caller.buddy.context({});
  expect(clamped.size).toBe(MODEL_WINDOW);
  expect(clamped.clampReason).not.toBeNull();
  await expect(page.getByText(clamped.clampReason ?? "", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: CONTEXT_SIZE_DEFAULT, exact: true }).click();
  await expect(page.getByRole("button", { name: CONTEXT_SIZE_DEFAULT, exact: true })).toHaveCount(0);
  expect(await caller.buddy.context({})).toMatchObject({ requested: null, size: MODEL_WINDOW, clampReason: null });
});

test("the familiar's preset picker stores Same as chat, a named preset, and its own loop defaults", async ({ corpus, mount, page }) => {
  using replies = finiteReplies<Scripted>("settings-preset-choice", []);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await buddyUser(root, true);
  const named = await caller.preset.create({ name: NAMED_PRESET, kind: "chat" });
  await serveDen({ page, corpus }, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  await openFamiliarSettings(page);

  // Each pick lands as the same stored shape a chat role writes: the active preset, this preset, then the loop's own.
  await pickPreset(page, SAME_AS_CHAT);
  await expect.poll(async () => (await caller.settings.getUserSettings()).config.buddy.preset).toEqual({ kind: "same-as-chat" });
  await pickPreset(page, named.name);
  await expect.poll(async () => (await caller.settings.getUserSettings()).config.buddy.preset).toEqual({ kind: "preset", presetId: named.id });
  await pickPreset(page, LOOP_DEFAULTS);
  await expect.poll(async () => (await caller.settings.getUserSettings()).config.buddy.preset).toBeNull();
});

test("a deleted preset reads as the familiar's own loop defaults, and a pick from there stores", async ({ corpus, mount, page }) => {
  using replies = finiteReplies<Scripted>("settings-preset-deleted", []);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await buddyUser(root, true);
  const doomed = await caller.preset.create({ name: "Gone", kind: "chat" });
  const live = await caller.preset.create({ name: "Still here", kind: "chat" });
  await caller.settings.updateUserSettingsSection({ section: "buddy", patch: { preset: { kind: "preset", presetId: doomed.id } } });
  await caller.preset.remove({ id: doomed.id, scriptIds: [] });
  await serveDen({ page, corpus }, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  await openFamiliarSettings(page);

  // The stored choice names a preset no longer on the list, so the familiar's surface says its own defaults arm.
  const trigger = page.getByRole("combobox", { name: FAMILIAR_PRESET, exact: true });
  await expect(trigger).toContainText(LOOP_DEFAULTS);
  await expect(trigger).not.toContainText(doomed.name);

  // The fallback is a live state: a pick from it stores the new choice.
  await pickPreset(page, live.name);
  await expect.poll(async () => (await caller.settings.getUserSettings()).config.buddy.preset).toEqual({ kind: "preset", presetId: live.id });
});

test("the grants editor shows what is stored, and Save replaces the whole set", async ({ corpus, mount, page }) => {
  using replies = finiteReplies<Scripted>("settings-grants", []);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await buddyUser(root, true);
  await caller.buddy.startSession({ name: SESSION });
  await serveDen({ page, corpus }, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  await openFamiliarSettings(page);
  const box = (action: AgentAction): ReturnType<Page["getByRole"]> => page.getByRole("checkbox", { name: BUDDY_GRANT_WORDS[action].label, exact: true });
  const save = page.getByRole("button", { name: GRANTS_SAVE, exact: true });

  // The editor offers exactly the contract's tuple, each a grant some server read checks.
  await expect(page.getByRole("checkbox")).toHaveCount(AGENT_ACTIONS.length);
  // What the server holds is what shows: the build grants ticked, the rest not. Nothing to save yet.
  await expect(box("build")).toBeChecked();
  await expect(box("test-run")).toBeChecked();
  await expect(box("propose")).not.toBeChecked();
  await expect(box("settings")).not.toBeChecked();
  await expect(save).toBeDisabled();
  // This editor holds its changes until Save, and says so beside the button; the size and the switches above save on their own.
  await expect(page.getByText(GRANTS_SAVE_NOTE, { exact: true })).toBeVisible();
  // The test-run grant carries its consent on screen.
  await expect(box("test-run")).toHaveAccessibleDescription(BUDDY_GRANT_WORDS["test-run"].description);

  await box("propose").click();
  await box("build").click();
  await save.click();
  await expect(save).toBeDisabled();
  await expect(box("propose")).toBeChecked();
  await expect(box("build")).not.toBeChecked();
  expect(await caller.buddy.grants()).toStrictEqual(["workspace-write", "test-run", "propose"]);
});

test("a session's delete from its row asks first, Cancel leaves it, and Delete removes that session and shows the other", async ({ corpus, mount, page }) => {
  using replies = finiteReplies<Scripted>("settings-delete-session", []);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await buddyUser(root, true);
  const doomed = await caller.buddy.startSession({ name: SESSION });
  await caller.buddy.startSession({ name: OTHER_SESSION });
  await serveDen({ page, corpus }, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  // The Den opens on the newest session; the one to delete is picked and deleted from its own row.
  await sessionRow(page, SESSION).click();
  await expect(sessionRow(page, SESSION)).toHaveAttribute("aria-current", "true");
  const askDelete = async (): Promise<void> => {
    await sessionRow(page, SESSION).hover();
    await page.getByRole("button", { name: rowActionsName(SESSION), exact: true }).click();
    await page.getByRole("menu").getByRole("menuitem", { name: ROW_DELETE_NAME, exact: true }).click();
  };
  await askDelete();
  const confirm = page.getByRole("alertdialog", { name: deleteConfirmTitle(SESSION), exact: true });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: DIALOG_VERBS.cancel, exact: true }).click();
  await expect(confirm).toHaveCount(0);
  expect((await caller.buddy.listSessions()).map((session) => session.id)).toContain(doomed.id);

  await askDelete();
  await confirm.getByRole("button", { name: ROW_DELETE_NAME, exact: true }).click();
  await expect(sessionRow(page, SESSION)).toHaveCount(0);
  await expect(sessionRow(page, OTHER_SESSION)).toHaveAttribute("aria-current", "true");
  expect((await caller.buddy.listSessions()).map((session) => session.name)).toStrictEqual([OTHER_SESSION]);
});

test("a session running a build offers no Delete from its row", async ({ corpus, mount, page }) => {
  using replies = finiteReplies<Scripted>("settings-delete-session-active", []);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await buddyUser(root, true);
  const busy = await caller.buddy.startSession({ name: SESSION });
  await caller.buddy.startSession({ name: OTHER_SESSION });
  // A queued build owns the session's workspace; with the harness's jobs off it stays active until run.
  await caller.buddy.send({ sessionId: busy.id, text: "Build me a thing." });
  await serveDen({ page, corpus }, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  await expect(sessionRow(page, SESSION)).toBeVisible();
  // Delete would pull the workspace out from under the run, so the busy row offers no actions at all.
  await expect(page.getByRole("button", { name: rowActionsName(SESSION), exact: true })).toHaveCount(0);
  // A session with no live build keeps its Delete.
  await expect(page.getByRole("button", { name: rowActionsName(OTHER_SESSION), exact: true })).toHaveCount(1);
});

test("deleting the familiar asks first and says what goes, and the Den becomes the hatch offer", async ({ corpus, mount, page }) => {
  using replies = finiteReplies<Scripted>("settings-delete-buddy", []);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await buddyUser(root, true);
  await caller.buddy.startSession({ name: SESSION });
  await serveDen({ page, corpus }, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  await openFamiliarSettings(page);

  await familiarSettings(page).getByRole("button", { name: BUDDY_DELETE_ACTION, exact: true }).click();
  const confirm = page.getByRole("alertdialog", { name: BUDDY_DELETE_CONFIRM_TITLE, exact: true });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: DIALOG_VERBS.cancel, exact: true }).click();
  await expect(confirm).toHaveCount(0);
  expect(await caller.buddy.status()).toMatchObject({ hatched: true });

  await familiarSettings(page).getByRole("button", { name: BUDDY_DELETE_ACTION, exact: true }).click();
  await page
    .getByRole("alertdialog", { name: BUDDY_DELETE_CONFIRM_TITLE, exact: true })
    .getByRole("button", { name: BUDDY_DELETE_CONFIRM_LABEL, exact: true })
    .click();
  await expect.poll(async () => (await caller.buddy.status()).hatched).toBe(false);
  await backToDen(page);
  await expect(page.getByRole("button", { name: DEN_LIST_HATCH_ACTION, exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: DEN_HATCH_TITLE, exact: true })).toBeVisible();
  expect(await caller.buddy.status()).toMatchObject({ hatched: false });
});

test("the settings notes are no larger than the descriptions they sit under", async ({ corpus, mount, page }) => {
  using replies = finiteReplies<Scripted>("settings-notes", []);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await buddyUser(root, true);
  await caller.buddy.startSession({ name: SESSION });
  await serveDen({ page, corpus }, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  await openFamiliarSettings(page);

  const sizeOf = (text: string): Promise<number> =>
    page
      .getByText(text, { exact: true })
      .first()
      .evaluate((node) => Number.parseFloat(getComputedStyle(node).fontSize));
  // The switch's description is the size a note sits under.
  const description = await sizeOf(BUDDY_ON_DESCRIPTION);
  expect(description).toBeGreaterThan(0);
  for (const note of [CONTEXT_SIZE_NOTE, GRANTS_NOTE, BUDDY_DELETE_DESCRIPTION]) {
    expect(await sizeOf(note), note).toBeLessThanOrEqual(description);
  }
});

const PLATE = '[data-slot="den-personality"]';

test("a canned soul's personality shows on the name plate and in settings", async ({ corpus, mount, page }) => {
  using replies = finiteReplies<Scripted>("settings-personality-canned", []);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await buddyUser(root, true);
  await caller.buddy.startSession({ name: SESSION });
  const { personality } = await caller.buddy.companion();
  expect(personality).not.toBe("");
  await serveDen({ page, corpus }, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  await expect(page.locator(PLATE)).toHaveText(personality);
  await openFamiliarSettings(page);
  await expect(familiarSettings(page).getByText(personality, { exact: true })).toBeVisible();
});

test("a soul the familiar's model wrote at the hatch shows on the name plate and in settings", async ({ corpus, mount, page }) => {
  const written = "Quiet and kind. It hums when it works.";
  using replies = finiteReplies<Scripted>("settings-personality-soul", [{ payload: JSON.stringify({ name: "Moss", personality: written }) }]);
  await using root = await buddyCorpusHarness(() => replies.take());
  const { caller, model } = await unhatchedUser(root);
  await serveDen({ page, corpus }, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  await hatchThroughPopup(page, { model });
  await page.getByRole("main").getByRole("button", { name: DEN_NEW_SESSION_ACTION, exact: true }).click();

  await expect(page.locator(PLATE)).toHaveText(written);
  await openFamiliarSettings(page);
  await expect(familiarSettings(page).getByText(written, { exact: true })).toBeVisible();
  expect((await caller.buddy.companion()).personality).toBe(written);
});

test("a Den with no session still reaches the familiar's settings", async ({ corpus, mount, page }) => {
  using replies = finiteReplies<Scripted>("settings-no-session", []);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await buddyUser(root, true);
  await serveDen({ page, corpus }, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  await expect(page.getByRole("heading", { name: DEN_NO_SESSION_TITLE, exact: true })).toBeVisible();
  await expect(page.getByRole("main").getByRole("button", { name: DEN_NEW_SESSION_ACTION, exact: true })).toBeVisible();
  await openFamiliarSettings(page);
  await expect(page.getByRole("switch", { name: BUDDY_ON_LABEL, exact: true })).toBeChecked();
  await expect(familiarSettings(page).getByRole("button", { name: BUDDY_DELETE_ACTION, exact: true })).toBeVisible();
});

test("the sleep row's teacher door lands on its leaf in the familiar's Settings teacher, not the active section's pane", async ({ corpus, mount, page }) => {
  using replies = finiteReplies<Scripted>("settings-teacher-door", []);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await buddyUser(root, true);
  await serveDen({ page, corpus }, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  // The Den asked for no settings landing of its own.
  const target = page.locator('[data-slot="config-target-readout"]');
  await expect(target).toHaveAttribute("data-config-target", "");

  await openFamiliarSettings(page);
  const sleep = configSubcategory(CONFIG_CATALOG.buddy, "sleep");
  const label = configSettingLabel(sleep, "idleMinutes");
  const gloss = settingGloss(CONFIG_CATALOG.buddy.sleep.settings["idle-minutes"].teach.summary);
  const row = page.locator('[data-slot="den-sleep"] [data-slot="setting-row"]');
  // The row's `i` is the teacher door, named for the row it annotates.
  await row.getByRole("button", { name: hintTriggerName(label), exact: true }).click();

  // The door LANDS through the one place/link seam: the buddy group's sleep section, on this leaf.
  await expect(target).toHaveAttribute("data-config-target", ["buddy", sleep.id, "idle-minutes"].join("/"));
  // The pane that opens is the familiar's Settings teacher — headed by this leaf, carrying its gloss — not the Den's pane.
  await expect(familiarSettings(page)).toBeVisible();
  await expect(page.locator('[data-slot="context-bracket-band"]')).toContainText(label);
  await expect(page.locator('[data-slot="context-bracket"]')).toContainText(gloss);
  await expect(page.getByRole("tab", { name: DEN_MEMORIES_TAB, exact: true })).toHaveCount(0);
});

/** A user with a tool-calling model and no familiar yet, the Den served for them: the hatch form's starting point. */
async function unhatchedUser(root: Harness): Promise<{ readonly caller: Caller; readonly model: string }> {
  const caller = await buddyUser(root, false);
  return { caller, model: (await toolModel(caller)).summary };
}

test("the hatch form's grants start on the build set, and what the user ticks is what the familiar hatches with", async ({ corpus, mount, page }) => {
  using replies = finiteReplies<Scripted>("settings-hatch-grants", []);
  await using root = await buddyCorpusHarness(() => replies.take());
  const { caller, model } = await unhatchedUser(root);
  await serveDen({ page, corpus }, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  const box = (action: AgentAction): ReturnType<Page["getByRole"]> => page.getByRole("checkbox", { name: BUDDY_GRANT_WORDS[action].label, exact: true });

  // The starting ticks are the actions a familiar needs to build and run a plugin; a settings change starts unticked. The
  // grants are one of the popup's folded choices, so they are read and moved after More choices opens.
  await hatchThroughPopup(page, {
    model,
    choices: async (): Promise<void> => {
      await expect(box("workspace-write")).toBeChecked();
      await expect(box("build")).toBeChecked();
      await expect(box("test-run")).toBeChecked();
      await expect(box("propose")).toBeChecked();
      await expect(box("settings")).not.toBeChecked();
      await box("test-run").click();
      await box("propose").click();
      await page.getByRole("switch", { name: HATCH_SOUL_LABEL, exact: true }).click();
    },
  });

  await expect(page.getByRole("heading", { name: DEN_NO_SESSION_TITLE, exact: true })).toBeVisible();
  expect(await caller.buddy.grants()).toStrictEqual(["workspace-write", "build"]);
});

test("the grants go with the hatch: a refused hatch keeps the form and the user's ticks, and the next one hatches with them", async ({
  corpus,
  mount,
  page,
}) => {
  using replies = finiteReplies<Scripted>("settings-hatch-grants-failed", []);
  await using root = await buddyCorpusHarness(() => replies.take());
  const { caller, model } = await unhatchedUser(root);
  let failing = true;
  // A separate grants save would always fail here, so the grants can land only through the hatch itself.
  await serveDenDoors({ page, corpus }, caller, PROCEDURES, {
    ...serveCorpusProcedures(caller, ["buddy.hatch"], () => (failing ? trpcError() : undefined)),
    ...serveCorpusProcedures(caller, ["buddy.setGrants"], () => trpcError()),
  });
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  const box = (action: AgentAction): ReturnType<Page["getByRole"]> => page.getByRole("checkbox", { name: BUDDY_GRANT_WORDS[action].label, exact: true });

  await hatchThroughPopup(page, {
    model,
    choices: async (): Promise<void> => {
      await box("settings").click();
      await page.getByRole("switch", { name: HATCH_SOUL_LABEL, exact: true }).click();
    },
  });

  // Nothing hatched, so the form stays with the ticks still in hand: reopening the popup shows them.
  await expect(page.getByRole("button", { name: DEN_HATCH_ACTION, exact: true })).toBeEnabled();
  expect(await caller.buddy.status()).toMatchObject({ hatched: false });
  await expect(page.getByRole("heading", { name: DEN_NO_SESSION_TITLE, exact: true })).toHaveCount(0);
  const popup = await openHatchPopup(page);
  await openHatchChoices(popup);
  await expect(box("settings")).toBeChecked();
  await expect(box("build")).toBeChecked();

  // Hatch again once the server answers: the familiar is born with the same ticks and the Den opens.
  failing = false;
  await hatchThroughPopup(page, { model, opened: true });
  await expect(page.getByRole("heading", { name: DEN_NO_SESSION_TITLE, exact: true })).toBeVisible();
  expect(await caller.buddy.grants()).toStrictEqual(["workspace-write", "build", "test-run", "propose", "settings"]);
});

for (const regime of REGIMES) {
  test.describe(regime.name, () => {
    test.use({ viewport: regime.viewport });
    test("the settings view and the hatch form's grants at this width", async ({ corpus, mount, page }, testInfo) => {
      using replies = finiteReplies<Scripted>(`settings-shots-${regime.name}`, [
        reply("Made the weather note."),
        reply("Made it dark."),
        facts([PREFERENCE, PROJECT]),
      ]);
      await using root = await buddyCorpusHarness(() => replies.take());
      const { caller: fresh } = await unhatchedUser(root);
      await serveDen({ page, corpus }, fresh);
      await denViewport(page, regime.width);
      const hatch = await mount<typeof DenStory>(STORY, {});
      // The list is the whole screen on a phone, so the hatch is reached through its door there; a desktop has the form beside the list.
      if (regime.name === "phone") {
        await page.getByRole("button", { name: DEN_LIST_HATCH_ACTION, exact: true }).click();
      }
      await expect(page.getByRole("button", { name: DEN_HATCH_ACTION, exact: true })).toBeVisible();
      // The grants are the popup's folded choice, so the shot opens it and the disclosure they live under.
      const popup = await openHatchPopup(page);
      await openHatchChoices(popup);
      await expect(page.getByRole("checkbox", { name: BUDDY_GRANT_WORDS["workspace-write"].label, exact: true })).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath(`cb-ui-a-hatch-${regime.name}.png`), fullPage: true });
      await hatch.unmount();

      const caller = await buddyUser(root, true);
      await drawFacts(root, caller);
      const kept = (await caller.buddy.listMemories()).find((memory) => memory.kind === PREFERENCE.kind);
      if (kept !== undefined) {
        await caller.buddy.keepMemory({ memoryId: kept.id });
      }
      await page.unrouteAll();
      await serveDen({ page, corpus }, caller);
      await denViewport(page, regime.width);
      await mount<typeof DenStory>(STORY, {});
      await showFamiliarPane(page);
      await openMemories(page);
      await expect(page.getByRole("list", { name: MEMORY_LIST_NAME, exact: true })).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath(`cb-ui-a-memories-${regime.name}.png`), fullPage: true });
      await openFamiliarSettings(page);
      await expect(familiarSettings(page)).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath(`cb-ui-a-settings-${regime.name}.png`), fullPage: true });
    });
  });
}
