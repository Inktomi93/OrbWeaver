// @subject packages/client/src/features/word-lists/surfaces/word-list-member-surface.tsx
// The Word lists member editor and landing, on a fresh database (the committed corpus predates the library), through the registered config content and the real verbs: the add field says
// what it skipped, a pasted block splits into phrases, a removed phrase comes back on Undo, a selection scoped to the
// search moves to another list, the effect autosaves, a rename can carry the presets that name the list, and an import
// shows what it will do before it writes, asking once more before a replace removes phrases. A risky phrase's row in a ban
// list says why it can wreck replies.

import { DEFAULT_PROMPT_CONFIG } from "@orb/contracts/preset";
import { createRegexScriptSchema } from "@orb/contracts/regex";
import { WORD_EFFECT_BAN } from "@orb/contracts/word-lists";
import type { WordListId } from "@orb/kit/ids";
import { boxOf, resolvedLength } from "@orb/testkit/browser/spec";
import { routeTrpc, SECTION_PROCEDURES, serveCorpusProcedures, trpcError } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createServerHarness } from "@orb/testkit/node/composed";
import { moreActionsName, selectActionName } from "@orb/ui/lib";
import { TOKENS } from "@orb/ui/tokens";
import type { Page } from "@playwright/test";
import { DIALOG_VERBS } from "#client/lib/dialog-verbs.ts";
import {
  WORD_ADD_FIELD_HINT,
  WORD_ADD_FIELD_NAME,
  WORD_ADD_NAME,
  WORD_EFFECT_VALUE_NAME,
  WORD_IMPORT_EXISTING_LIST_NAME,
  WORD_IMPORT_HOW_NAME,
  WORD_IMPORT_REPLACE_NAME,
  WORD_IMPORT_REPLACE_SUBMIT_NAME,
  WORD_IMPORT_SUBMIT_NAME,
  WORD_IMPORT_TARGET_NAME,
  WORD_LIST_IMPORT_NAME,
  WORD_LIST_RENAME_NAME,
  WORD_MOVE_NEW_LIST_NAME,
  WORD_MOVE_TO_NAME,
  WORD_NEW_LIST_SUBMIT_NAME,
  WORD_PHRASES_NAME,
  WORD_REMOVE_NAME,
  WORD_RENAME_PRESETS_NAME,
  WORD_SEARCH_NAME,
  WORD_SELECT_NAME,
  WORD_UNDO_NAME,
} from "#client/lib/word-lists-names.ts";
import type { WordRisk } from "#client/lib/word-risk.ts";
import { wordRiskLine } from "#client/lib/word-risk.ts";
import { forwardUserEvent } from "../../../components/_forward-user-event.ts";
import type { SelectionTitleStory, WordListsBusStory, WordListsStory } from "./_word-lists-stories.tsx";

const STORY = "tests/client/features/word-lists/surfaces/_word-lists-stories/WordListsStory";
const BUS_STORY = "tests/client/features/word-lists/surfaces/_word-lists-stories/WordListsBusStory";
const TITLE_STORY = "tests/client/features/word-lists/surfaces/_word-lists-stories/SelectionTitleStory";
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
  "regex.listScripts",
] as const;
const LIST = "Slop";
const OTHER = "Keepers";
const PHRASES = ["a testament to", "delve", "tapestry", "shivers down"] as const;
// One phrase per risk, each told apart by its own risk alone.
const RISKY: readonly { readonly phrase: string; readonly risk: WordRisk }[] = [
  { phrase: "...", risk: "punctuation" },
  { phrase: "because", risk: "common" },
  { phrase: "zq", risk: "short" },
];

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
  await expect(dialog).toContainText("Uses slop – attached, slop list");
  // The option's text is its label: a press on it unticks the box, and a second ticks it again.
  const alsoPresets = dialog.getByRole("checkbox", { name: WORD_RENAME_PRESETS_NAME, exact: true });
  await expect(alsoPresets).toBeChecked();
  await dialog.getByText(WORD_RENAME_PRESETS_NAME, { exact: true }).click();
  await expect(alsoPresets).not.toBeChecked();
  await dialog.getByText(WORD_RENAME_PRESETS_NAME, { exact: true }).click();
  await expect(alsoPresets).toBeChecked();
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
  // The merge-or-replace group has its own name, apart from the target group's.
  await dialog.getByRole("radiogroup", { name: WORD_IMPORT_HOW_NAME, exact: true }).getByRole("radio", { name: WORD_IMPORT_REPLACE_NAME, exact: true }).click();
  const preview = dialog.locator('[data-slot="word-import-preview"]');
  await expect(preview).toContainText("Adds 1 phrase.");
  await expect(preview).toContainText(`Removes 3 phrases from ${LIST}.`);
  // Nothing is written before the confirm.
  expect(await entriesOf(caller, id)).toEqual([...PHRASES]);
  await dialog.getByRole("button", { name: WORD_IMPORT_REPLACE_SUBMIT_NAME, exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: WORD_IMPORT_REPLACE_SUBMIT_NAME, exact: true }).click();
  await expect.poll(async () => entriesOf(caller, id)).toEqual(["delve", "fresh phrase"]);
  const done = page.getByRole("dialog").getByRole("status");
  await expect(done).toContainText(`to ${LIST}.`);
  // The finished line says what the replace removed, not only what it added.
  await expect(done).toContainText("Removed 3 phrases.");
});

test("in bulk mode each row's checkbox is a named control a screen reader reaches, and a tap on the row toggles it", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false });
  const { id } = await prepare(page, root);
  await mount<typeof WordListsStory>(STORY, { listId: id });

  await page.getByRole("button", { name: WORD_SELECT_NAME, exact: true }).click();
  const delve = page.getByRole("checkbox", { name: selectActionName("“delve”"), exact: true });
  await expect(delve).toBeVisible();
  await expect(delve).not.toBeChecked();
  // A tap on the row's text toggles the row, as the checkbox does.
  await page.getByRole("button", { name: "delve", exact: true }).click();
  await expect(delve).toBeChecked();
  await expect(page.getByRole("checkbox", { name: selectActionName("“tapestry”"), exact: true })).not.toBeChecked();
  await delve.click();
  await expect(delve).not.toBeChecked();
  // The focus ring stands off the box by its offset and its weight; all of it stays inside the list's scroller.
  const ring = await resolvedLength(
    page,
    `calc(var(${TOKENS["focus-ring.offset"].cssVar}) + var(${TOKENS["border-width.rule"].cssVar}))`,
    page.locator("body"),
  );
  const box = await boxOf(delve);
  const scroller = await boxOf(page.getByRole("list", { name: WORD_PHRASES_NAME, exact: true }));
  expect(box.x + box.width + ring).toBeLessThanOrEqual(scroller.x + scroller.width);
});

test("the Settings title names the open list after another collection's member, and React logs no error on the switch", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false });
  const { caller, id } = await prepare(page, root);
  const script = await caller.regex.createScript({
    input: createRegexScriptSchema.parse({ name: "Trim", findRegex: "x", replaceString: "y", targets: ["AI_OUTPUT"], passes: ["save"] }),
  });
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") {
      errors.push(message.text());
    }
  });
  await mount<typeof SelectionTitleStory>(TITLE_STORY, {
    members: [
      { kind: "regex", id: script.id, label: "Open the script" },
      { kind: "wordLists", id, label: "Open the list" },
    ],
  });
  const title = page.locator('[data-slot="selection-title"]');
  await page.getByRole("button", { name: "Open the script", exact: true }).click();
  await expect(title).toHaveText("Trim");
  await page.getByRole("button", { name: "Open the list", exact: true }).click();
  await expect(title).toHaveText(LIST);
  await page.getByRole("button", { name: "Open the script", exact: true }).click();
  await expect(title).toHaveText("Trim");
  expect(errors).toEqual([]);
});

test("moving phrases to a new list under a taken name keeps the dialog open with the refusal on the field", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false });
  const { caller, id, otherId } = await prepare(page, root);
  await mount<typeof WordListsStory>(STORY, { listId: id });

  await page.getByRole("button", { name: moreActionsName("delve"), exact: true }).click();
  await page.getByRole("menuitem", { name: WORD_MOVE_TO_NAME, exact: true }).click();
  await page.getByRole("menuitem", { name: WORD_MOVE_NEW_LIST_NAME, exact: true }).click();
  const dialog = page.getByRole("dialog");
  const name = dialog.getByRole("textbox");
  await name.fill(OTHER);
  await dialog.getByRole("button", { name: WORD_NEW_LIST_SUBMIT_NAME, exact: true }).click();
  await expect(dialog.locator('[data-slot="field-error"]')).toBeVisible();
  await expect(name).toHaveValue(OTHER);
  expect(await entriesOf(caller, id)).toEqual([...PHRASES]);
  expect(await entriesOf(caller, otherId)).toEqual([]);

  // Positive control: a free name makes the list, moves the phrase and closes the dialog.
  await name.fill("Fresh");
  await dialog.getByRole("button", { name: WORD_NEW_LIST_SUBMIT_NAME, exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(async () => (await entriesOf(caller, id)).includes("delve")).toBe(false);
});

test("the search and the add field each show what they take", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false });
  const { id } = await prepare(page, root);
  await mount<typeof WordListsStory>(STORY, { listId: id });

  const search = page.getByRole("searchbox", { name: WORD_SEARCH_NAME, exact: true });
  const add = page.getByRole("textbox", { name: WORD_ADD_FIELD_NAME, exact: true });
  await expect(search).toHaveAttribute("placeholder", WORD_SEARCH_NAME);
  await expect(add).toHaveAttribute("placeholder", WORD_ADD_FIELD_HINT);
});

test("an add's result clears on the next action in the toolbar", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false });
  const { id } = await prepare(page, root);
  await mount<typeof WordListsStory>(STORY, { listId: id });

  const search = page.getByRole("searchbox", { name: WORD_SEARCH_NAME, exact: true });
  const add = page.getByRole("textbox", { name: WORD_ADD_FIELD_NAME, exact: true });
  await add.fill("ozone");
  await page.getByRole("button", { name: WORD_ADD_NAME, exact: true }).click();
  const result = page.getByText("Added 1.", { exact: true });
  await expect(result).toBeVisible();
  await search.fill("oz");
  await expect(result).toHaveCount(0);
});

test("the phrases fill the pane below the toolbar, so a long list shows as many rows as the pane holds", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false });
  const caller = await root.internalCallerFor(root.ownerId);
  const list = await caller.wordLists.create({
    name: LIST,
    effect: WORD_EFFECT_BAN,
    entries: Array.from({ length: 60 }, (_unused, at) => `phrase ${String(at)}`),
  });
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
  await mount<typeof WordListsStory>(STORY, { listId: list.id });

  const rows = page.getByRole("list", { name: WORD_PHRASES_NAME, exact: true });
  await expect(rows.getByText("phrase 0", { exact: true })).toBeVisible();
  const pane = await boxOf(page.locator('[data-slot="config-content"]'));
  const scroller = await boxOf(rows);
  // The list's foot meets the pane's foot, less the body's own block inset.
  const inset = await resolvedLength(page, `var(${TOKENS["spacing.inset-section"].cssVar})`, page.locator("body"));
  expect(scroller.y + scroller.height).toBeGreaterThanOrEqual(pane.y + pane.height - inset - 1);
  // The pane itself does not scroll: the list scrolls inside it.
  const paneScrolls = await page.locator('[data-slot="config-content"]').evaluate((node) => node.scrollHeight > node.clientHeight + 1);
  expect(paneScrolls).toBe(false);
});

test("a ban row on a risky phrase says why it can wreck replies, and an ordinary phrase's row says nothing of it", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false });
  const caller = await root.internalCallerFor(root.ownerId);
  const list = await caller.wordLists.create({ name: LIST, effect: WORD_EFFECT_BAN, entries: [...RISKY.map(({ phrase }) => phrase), "tapestry"] });
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
  await mount<typeof WordListsStory>(STORY, { listId: list.id });

  const rows = page.getByRole("list", { name: WORD_PHRASES_NAME, exact: true });
  for (const { phrase, risk } of RISKY) {
    await expect(rows.getByRole("listitem").filter({ hasText: phrase }).first()).toContainText(wordRiskLine(risk, WORD_EFFECT_BAN));
  }
  // The control: the ordinary phrase's row is drawn and warns of nothing.
  const ordinary = rows.getByRole("listitem").filter({ hasText: "tapestry" });
  await expect(ordinary).toBeVisible();
  await expect(ordinary).not.toContainText("Risky");
});

test.describe("at phone width", () => {
  test.use({ viewport: { width: 430, height: 900 } });

  test("a risky phrase's reason wraps in its row instead of being cut off", async ({ mount, page }) => {
    await using root = await createServerHarness({ startJobs: false });
    const caller = await root.internalCallerFor(root.ownerId);
    const list = await caller.wordLists.create({ name: LIST, effect: WORD_EFFECT_BAN, entries: RISKY.map(({ phrase }) => phrase) });
    await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
    await mount<typeof WordListsStory>(STORY, { listId: list.id });

    const rows = page.getByRole("list", { name: WORD_PHRASES_NAME, exact: true });
    const reason = rows.getByRole("listitem").filter({ hasText: "because" }).locator('[data-slot="list-row-subtitle"]');
    await expect(reason).toContainText(wordRiskLine("common", WORD_EFFECT_BAN));
    const clippedAcross = await reason.evaluate((node) => node.scrollWidth > node.clientWidth + 1);
    expect(clippedAcross).toBe(false);
  });
});

test("an empty library offers the import beside the create, and the import that fills it finishes on its result", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false });
  await using cleanup = new AsyncDisposableStack();
  const caller = await root.internalCallerFor(root.ownerId);
  const recorder = await routeTrpc(page, {
    ...serveCorpusProcedures(caller, PROCEDURES),
    "stream.attach": ({ ref }) => (ref.channel === "user" ? null : trpcError({ code: "NOT_FOUND" })),
    "stream.detach": ({ ref }) => (ref.channel === "user" ? null : trpcError({ code: "NOT_FOUND" })),
  });
  // The import's own write event refetches the census, which is what moves the library out of its empty arm.
  await forwardUserEvent(page, root, "wordListsChanged", cleanup);
  await mount<typeof WordListsBusStory>(BUS_STORY, {});

  const landing = page.locator('[data-collection="wordLists"]');
  await expect(landing.getByRole("button", { name: WORD_LIST_IMPORT_NAME, exact: true })).toBeVisible();
  await landing.locator('input[type="file"]').setInputFiles({ name: "slop.txt", mimeType: "text/plain", buffer: Buffer.from("delve\ntapestry") });
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator('[data-slot="word-import-preview"]')).toContainText("Adds 2 phrases.");
  const previews = recorder.count("wordLists.previewImport");
  const listReads = recorder.count("wordLists.list");
  await dialog.getByRole("button", { name: WORD_IMPORT_SUBMIT_NAME, exact: true }).click();
  // The first list flips the library out of its empty arm; the dialog lives through that and states what it did.
  await expect(dialog.getByRole("status")).toContainText("Added 2 phrases");
  // The write event refetches the library's reads in one pass. A finished import holds no preview to refetch: asked
  // again, the preview of a new list named "slop" would answer that the list already exists.
  await expect.poll(() => recorder.count("wordLists.list")).toBeGreaterThan(listReads);
  expect(recorder.count("wordLists.previewImport")).toBe(previews);
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  // Nothing is left to cancel: the finished dialog offers the list and its corner close, no Cancel.
  await expect(dialog.getByRole("button", { name: DIALOG_VERBS.cancel, exact: true })).toHaveCount(0);
  expect((await caller.wordLists.list()).map((row) => row.name)).toEqual(["slop"]);
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("the effect slider takes the row's width over its number, and its shown stop words never touch", async ({ mount, page }) => {
    await using root = await createServerHarness({ startJobs: false });
    const { id } = await prepare(page, root);
    await mount<typeof WordListsStory>(STORY, { listId: id });

    const slider = await boxOf(page.locator('[data-slot="word-list-member-editor"] [data-slot="slider-root"]'));
    const number = await boxOf(page.getByRole("textbox", { name: WORD_EFFECT_VALUE_NAME, exact: true }));
    // The number is the knob row's inline cell, so the slider keeps the rest of the row.
    expect(number.width).toBeLessThanOrEqual((await resolvedLength(page, `var(${TOKENS["width.number-inline"].cssVar})`, page.locator("body"))) + 1);
    expect(slider.width).toBeGreaterThan(number.width);
    const words = await page.locator('[data-slot="word-list-member-editor"] [data-slot="slider-mark"]:not([data-hidden])').evaluateAll((nodes) =>
      nodes.map((node) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return range.getBoundingClientRect();
      }),
    );
    for (const [at, word] of words.slice(1).entries()) {
      expect(word.left).toBeGreaterThan(words[at]?.right ?? Number.POSITIVE_INFINITY);
    }
  });
});
