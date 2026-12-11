// @subject packages/client/src/features/word-lists/surfaces/word-list-member-surface.tsx
// The Word lists member editor and landing, on a fresh database (the committed corpus predates the library), through the registered config content and the real verbs: the add field says
// what it skipped, a pasted block splits into phrases, a removed phrase comes back on Undo, a selection scoped to the
// search moves to another list, the effect autosaves, a rename can carry the presets that name the list, and an import
// shows what it will do before it writes, asking once more before a replace removes phrases.

import { DEFAULT_PROMPT_CONFIG } from "@orb/contracts/preset";
import { WORD_EFFECT_BAN } from "@orb/contracts/word-lists";
import type { WordListId } from "@orb/kit/ids";
import { routeTrpc, SECTION_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createServerHarness } from "@orb/testkit/node/composed";
import { moreActionsName } from "@orb/ui/lib";
import type { Page } from "@playwright/test";
import {
  WORD_ADD_FIELD_NAME,
  WORD_ADD_NAME,
  WORD_EFFECT_VALUE_NAME,
  WORD_IMPORT_EXISTING_LIST_NAME,
  WORD_IMPORT_REPLACE_NAME,
  WORD_IMPORT_REPLACE_SUBMIT_NAME,
  WORD_IMPORT_TARGET_NAME,
  WORD_LIST_RENAME_NAME,
  WORD_MOVE_TO_NAME,
  WORD_REMOVE_NAME,
  WORD_SEARCH_NAME,
  WORD_SELECT_NAME,
  WORD_UNDO_NAME,
} from "#client/lib/word-lists-names.ts";
import type { WordListsStory } from "./_word-lists-stories.tsx";

const STORY = "tests/client/features/word-lists/surfaces/_word-lists-stories/WordListsStory";
const PROCEDURES = [
  ...SECTION_PROCEDURES,
  "wordLists.list",
  "wordLists.get",
  "wordLists.usage",
  "wordLists.status",
  "wordLists.update",
  "wordLists.rename",
  "wordLists.create",
  "wordLists.removeWords",
  "wordLists.moveWords",
  "wordLists.previewImport",
  "wordLists.importWords",
  "preset.list",
] as const;
const LIST = "Slop";
const OTHER = "Keepers";
const PHRASES = ["a testament to", "delve", "tapestry", "shivers down"] as const;

type Root = Awaited<ReturnType<typeof createServerHarness>>;
type Caller = Awaited<ReturnType<Root["internalCallerFor"]>>;

test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false });

async function prepare(page: Page, root: Root): Promise<{ readonly caller: Caller; readonly id: WordListId; readonly otherId: WordListId }> {
  const caller = await root.internalCallerFor(root.ownerId);
  const list = await caller.wordLists.create({ name: LIST, effect: WORD_EFFECT_BAN, entries: [...PHRASES] });
  const other = await caller.wordLists.create({ name: OTHER, effect: -20, entries: [] });
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
  return { caller, id: list.id, otherId: other.id };
}

const entriesOf = async (caller: Caller, id: WordListId): Promise<readonly string[]> => (await caller.wordLists.get({ id })).entries;

test("the add field says what it skipped, a pasted block splits, and a removed phrase comes back on Undo", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false });
  const { caller, id } = await prepare(page, root);
  await mount<typeof WordListsStory>(STORY, { listId: id });

  const add = page.getByRole("textbox", { name: WORD_ADD_FIELD_NAME, exact: true });
  await add.fill("delve");
  await page.getByRole("button", { name: WORD_ADD_NAME, exact: true }).click();
  await expect(page.getByText("Added 0. 1 was already in the list.", { exact: true })).toBeVisible();

  await add.focus();
  await page.evaluate((text) => {
    const data = new DataTransfer();
    data.setData("text/plain", text);
    document.activeElement?.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, "ozone\n\nelara\ndelve");
  await expect.poll(async () => entriesOf(caller, id)).toEqual([...PHRASES, "ozone", "elara"]);
  await expect(page.getByText("Added 2. 1 was already in the list.", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: moreActionsName("tapestry"), exact: true }).click();
  await page.getByRole("menuitem", { name: WORD_REMOVE_NAME, exact: true }).click();
  await expect.poll(async () => (await entriesOf(caller, id)).includes("tapestry")).toBe(false);
  await page.locator('[data-slot="toast-root"]').getByRole("button", { name: WORD_UNDO_NAME, exact: true }).click();
  await expect.poll(async () => (await entriesOf(caller, id)).includes("tapestry")).toBe(true);
});

test("a selection scoped to the search moves to another list, and the effect autosaves", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false });
  const { caller, id, otherId } = await prepare(page, root);
  await mount<typeof WordListsStory>(STORY, { listId: id });

  await page.getByRole("searchbox", { name: WORD_SEARCH_NAME, exact: true }).fill("st");
  await page.getByRole("button", { name: WORD_SELECT_NAME, exact: true }).click();
  // "st" matches two of the four phrases; select-all takes only those shown.
  await page.getByRole("button", { name: "Select all 2 shown", exact: true }).click();
  await page.locator('[data-slot="selection-bar-root"] [aria-haspopup="menu"]').click();
  await page.getByRole("menuitem", { name: WORD_MOVE_TO_NAME, exact: true }).click();
  await page.getByRole("menuitem", { name: OTHER, exact: true }).click();
  await expect.poll(async () => entriesOf(caller, otherId)).toEqual(["a testament to", "tapestry"]);
  expect(await entriesOf(caller, id)).toEqual(["delve", "shivers down"]);

  const effect = page.getByRole("textbox", { name: WORD_EFFECT_VALUE_NAME, exact: true });
  await effect.fill("-30");
  await effect.press("Tab");
  await expect.poll(async () => (await caller.wordLists.get({ id })).effect).toBe(-30);
});

test("a rename names the presets that use the list and renames it in them too", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false });
  const { caller, id } = await prepare(page, root);
  const preset = await caller.preset.create({
    name: "Uses slop",
    kind: "generation",
    config: { ...DEFAULT_PROMPT_CONFIG, params: { wordLists: [LIST], slopList: LIST } },
  });
  await mount<typeof WordListsStory>(STORY, { listId: id });

  await page.getByRole("button", { name: moreActionsName(LIST), exact: true }).click();
  await page.getByRole("menuitem", { name: WORD_LIST_RENAME_NAME, exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Uses slop (attached, slop list)");
  await dialog.getByRole("textbox").fill("Purple prose");
  await dialog.getByRole("button", { name: WORD_LIST_RENAME_NAME, exact: true }).click();
  await expect.poll(async () => (await caller.preset.get({ id: preset.id })).config.params.wordLists).toEqual(["Purple prose"]);
  expect((await caller.preset.get({ id: preset.id })).config.params.slopList).toBe("Purple prose");
});

test("an import shows what it adds and removes before it writes, and a replace asks once more", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false });
  const { caller, id } = await prepare(page, root);
  await mount<typeof WordListsStory>(STORY, { listId: null });

  await page
    .locator('[data-collection="wordLists"] input[type="file"]')
    .setInputFiles({ name: "more.txt", mimeType: "text/plain", buffer: Buffer.from("delve\nfresh phrase") });
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio", { name: WORD_IMPORT_EXISTING_LIST_NAME, exact: true }).click();
  await dialog.getByRole("combobox", { name: WORD_IMPORT_TARGET_NAME, exact: true }).click();
  await page.getByRole("option", { name: LIST, exact: true }).click();
  await dialog.getByRole("radio", { name: WORD_IMPORT_REPLACE_NAME, exact: true }).click();
  const preview = dialog.locator('[data-slot="word-import-preview"]');
  await expect(preview).toContainText("Adds 1 phrase.");
  await expect(preview).toContainText(`Removes 3 phrases from ${LIST}.`);
  // Nothing is written before the confirm.
  expect(await entriesOf(caller, id)).toEqual([...PHRASES]);
  await dialog.getByRole("button", { name: WORD_IMPORT_REPLACE_SUBMIT_NAME, exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: WORD_IMPORT_REPLACE_SUBMIT_NAME, exact: true }).click();
  await expect.poll(async () => entriesOf(caller, id)).toEqual(["delve", "fresh phrase"]);
  await expect(page.getByRole("dialog").getByRole("status")).toContainText(`to ${LIST}.`);
});
