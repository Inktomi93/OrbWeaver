// @subject packages/client/src/features/word-lists/components/word-list-context-body.tsx
// @subject packages/client/src/features/config/components/config-teacher.tsx
// A Word list's description, on a fresh database (the committed corpus predates the library): the About tab shows it
// through the Settings pane's own teacher and the collection's `about` arm, a list nobody described shows none, each
// shipped list shows its own in the About tab and the library row, and the owner writes one in the list's editor, which
// autosaves and is there when the list opens again. The editor holds the description to the contract's cap, and a
// description over it never holds back the effect saved beside it.

import { WORD_EFFECT_BAN, WORD_LIST_DESCRIPTION_MAX } from "@orb/contracts/word-lists";
import { routeTrpc, SECTION_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createServerHarness } from "@orb/testkit/node/composed";
import { WORD_EFFECT_VALUE_NAME, WORD_LIST_DESCRIPTION_FIELD_NAME, WORD_LISTS_GROUP_LABEL } from "#client/lib/word-lists-names.ts";
import type { WordListAboutTabStory, WordListsStory } from "./_word-lists-stories.tsx";

const ABOUT_TAB_STORY = "tests/client/features/word-lists/surfaces/_word-lists-stories/WordListAboutTabStory";
const STORY = "tests/client/features/word-lists/surfaces/_word-lists-stories/WordListsStory";
const PROCEDURES = [
  ...SECTION_PROCEDURES,
  "wordLists.list",
  "wordLists.get",
  "wordLists.usage",
  "wordLists.status",
  "wordLists.update",
  "preset.list",
] as const;
const FOR_NARRATION = "Phrases my narrator leans on.";

test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false });

test("the About tab shows a list's description through the Settings pane's own seam, and an undescribed list shows none", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false });
  const caller = await root.internalCallerFor(root.ownerId);
  // A ban list also lists its risky phrases, so the undescribed list's About body still renders something to wait on.
  const described = await caller.wordLists.create({ name: "Narration", description: FOR_NARRATION, effect: WORD_EFFECT_BAN, entries: ["because"] });
  const bare = await caller.wordLists.create({ name: "Bare", effect: WORD_EFFECT_BAN, entries: ["because"] });
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));

  await mount<typeof WordListAboutTabStory>(ABOUT_TAB_STORY, { listId: described.id });
  const teacher = page.locator('[data-slot="teacher-about"]');
  await expect(teacher.locator('[data-slot="word-list-description"]')).toHaveText(FOR_NARRATION);

  await mount<typeof WordListAboutTabStory>(ABOUT_TAB_STORY, { listId: bare.id });
  // The control: the collection's About arm rendered for this list.
  await expect(teacher.locator('[data-slot="word-list-risks"]')).toBeVisible();
  await expect(teacher.locator('[data-slot="word-list-description"]')).toHaveCount(0);
});

test("each shipped list shows its own description in the About tab and in the library row", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false });
  const caller = await root.internalCallerFor(root.ownerId);
  await root.app.contentSeeder.ensureSeeded(await root.principalFor(root.ownerId));
  const shipped = (await caller.wordLists.list()).filter((list) => list.source !== null);
  expect(shipped.length, "the premise: the owner's seed landed the shipped lists").toBeGreaterThan(0);
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));

  await mount<typeof WordListsStory>(STORY, { listId: null });
  const rows = page.getByRole("list", { name: WORD_LISTS_GROUP_LABEL, exact: true });
  for (const list of shipped) {
    if (list.description === null) {
      throw new Error(`the shipped list ${list.name} carries no description`);
    }
    await expect(rows.getByRole("listitem").filter({ hasText: list.name })).toContainText(list.description);
  }

  for (const list of shipped) {
    await mount<typeof WordListAboutTabStory>(ABOUT_TAB_STORY, { listId: list.id });
    await expect(page.locator('[data-slot="word-list-description"]')).toHaveText(list.description ?? "");
  }
});

test("the owner writes a description in the list's editor, and it is there when the list opens again", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false });
  const caller = await root.internalCallerFor(root.ownerId);
  const list = await caller.wordLists.create({ name: "Narration", entries: ["delve"] });
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));

  await mount<typeof WordListsStory>(STORY, { listId: list.id });
  const field = page.getByRole("textbox", { name: WORD_LIST_DESCRIPTION_FIELD_NAME, exact: true });
  await expect(field).toHaveValue("");
  await field.fill(FOR_NARRATION);
  await expect.poll(async () => (await caller.wordLists.get({ id: list.id })).description).toBe(FOR_NARRATION);

  await mount<typeof WordListsStory>(STORY, { listId: list.id });
  await expect(page.getByRole("textbox", { name: WORD_LIST_DESCRIPTION_FIELD_NAME, exact: true })).toHaveValue(FOR_NARRATION);
});

test("the editor takes a description up to the cap and no further, and the effect beside it still saves", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false });
  const caller = await root.internalCallerFor(root.ownerId);
  const list = await caller.wordLists.create({ name: "Narration", entries: ["delve"] });
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));

  await mount<typeof WordListsStory>(STORY, { listId: list.id });
  const field = page.getByRole("textbox", { name: WORD_LIST_DESCRIPTION_FIELD_NAME, exact: true });
  await field.fill("x".repeat(WORD_LIST_DESCRIPTION_MAX + 1));
  await expect(field).toHaveValue("x".repeat(WORD_LIST_DESCRIPTION_MAX));
  const effect = page.getByRole("textbox", { name: WORD_EFFECT_VALUE_NAME, exact: true });
  await effect.fill("-30");
  await effect.press("Tab");
  await expect.poll(async () => (await caller.wordLists.get({ id: list.id })).effect).toBe(-30);
  expect((await caller.wordLists.get({ id: list.id })).description).toBe("x".repeat(WORD_LIST_DESCRIPTION_MAX));
});

test("a description that reached the editor over the cap is the field's error, and the effect beside it still saves", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false });
  const caller = await root.internalCallerFor(root.ownerId);
  const list = await caller.wordLists.create({ name: "Narration", description: FOR_NARRATION, entries: ["delve"] });
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));

  await mount<typeof WordListsStory>(STORY, { listId: list.id });
  const field = page.getByRole("textbox", { name: WORD_LIST_DESCRIPTION_FIELD_NAME, exact: true });
  await expect(field).toHaveValue(FOR_NARRATION);
  // Text set by script rather than typed is the one way past the box's own cap: an older build's saved draft arrives so.
  await field.evaluate(
    (box, text) => {
      if (!(box instanceof HTMLTextAreaElement)) {
        throw new Error("the description field is no textarea");
      }
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(box, text);
      box.dispatchEvent(new Event("input", { bubbles: true }));
    },
    "x".repeat(WORD_LIST_DESCRIPTION_MAX + 1),
  );
  await expect(field).toHaveAttribute("aria-invalid", "true");
  const effect = page.getByRole("textbox", { name: WORD_EFFECT_VALUE_NAME, exact: true });
  await effect.fill("-30");
  await effect.press("Tab");
  await expect.poll(async () => (await caller.wordLists.get({ id: list.id })).effect).toBe(-30);
  // The server never took the over-cap text: the stored description is the one the list had.
  expect((await caller.wordLists.get({ id: list.id })).description).toBe(FOR_NARRATION);
});
