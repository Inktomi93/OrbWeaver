// @subject packages/client/src/features/world-info/components/world-info-collection-rows.tsx
// @subject packages/client/src/features/world-info/surfaces/world-info-member-surface.tsx
// A book row in the library says when the book or any entry in it last changed, each entry row inside a book says when that entry was edited,
// and an open entry says when it was made.
import { createBookSchema, createEntrySchema } from "@orb/contracts/world-info";
import { createTimeLib, MS_PER_DAY, UTC_TIME_ZONE } from "@orb/kit/time";
import type { ShellAmbientStory } from "@orb/testkit/browser";
import { seedShellState } from "@orb/testkit/browser/spec";
import { createShellAmbientReads, routeTrpc, SECTION_PROCEDURES, SHELL_MOUNT_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { WORLD_INFO_GROUP_LABEL } from "#client/features/world-info/lib/world-info-names.ts";
import { CREATED_STAMP_LEAD, EDITED_STAMP_LEAD } from "#client/lib/stamp-copy.ts";
import type { WorldInfoMemberStory } from "./_member-stories.tsx";

const SHELL_STORY = "tests/support/browser/ct-shell-reads-stories/ShellAmbientStory";
const MEMBER_STORY = "tests/client/features/world-info/surfaces/_member-stories/WorldInfoMemberStory";
const LIBRARY_PROCEDURES = [...SECTION_PROCEDURES, ...SHELL_MOUNT_PROCEDURES, "worldInfo.listBooksWithUsage", "worldInfo.listGlobal"] as const;
const MEMBER_PROCEDURES = [
  "worldInfo.listBooksWithUsage",
  "worldInfo.listAttachmentsForBook",
  "worldInfo.listGlobal",
  "persona.list",
  "worldInfo.getBook",
  "worldInfo.listEntries",
  "settings.getUserSettings",
] as const;

test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false });

// The client timeLib reads browser storage this Node side lacks; the kit formatter it wraps renders in the CT's UTC zone.
const VIEWER_TIME = createTimeLib({ timeZone: UTC_TIME_ZONE });

test("every book row on screen in the World Info library says when the book last changed", async ({ corpus, mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  const books = await caller.worldInfo.listBooksWithUsage();
  expect(books.length).toBeGreaterThan(0);
  await routeTrpc(page, { ...createShellAmbientReads(corpus, root.ownerId), ...serveCorpusProcedures(caller, LIBRARY_PROCEDURES) });
  await seedShellState(page, { activeSection: "config" });
  await mount<typeof ShellAmbientStory>(SHELL_STORY, {});
  await page
    .getByRole("button", { name: new RegExp(`^${RegExp.escape(WORLD_INFO_GROUP_LABEL)}`, "u") })
    .first()
    .click();
  // The library is virtualized, so the rows in the DOM are the window of books on screen; the rendered window is non-empty and each
  // row in it carries the stamp. The book row's stamp is the newer of its own edit and its entries', so it carries the shared edited lead.
  const rows = page.locator('[data-slot="list-row-root"]');
  await expect(rows.filter({ hasText: books[0]?.name ?? "" }).first()).toBeVisible();
  const rendered = await rows.all();
  expect(rendered.length).toBeGreaterThan(0);
  // Each row on screen prints its own book's time: the row's text names its book, and the stamp beside it is that book's stamp.
  for (const row of rendered) {
    const text = (await row.textContent()) ?? "";
    const book = books.filter((candidate) => text.includes(candidate.name)).toSorted((a, b) => b.name.length - a.name.length)[0];
    if (book === undefined) {
      throw new Error(`A library row names no book: ${text}`);
    }
    await expect(row).toContainText(`${EDITED_STAMP_LEAD} ${VIEWER_TIME.formatRelative(book.updatedAt)}`);
  }
});

test("every entry row inside a book carries its own compact edit stamp in the meta column", async ({ corpus, mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  const bookId = corpus.worldInfoLibrary?.ids.libraryBookId;
  if (bookId === undefined) {
    throw new Error("The corpus must hold a World Info library book");
  }
  const entries = await caller.worldInfo.listEntries({ bookId });
  expect(entries.length).toBeGreaterThan(0);
  await routeTrpc(page, serveCorpusProcedures(caller, MEMBER_PROCEDURES));
  const component = await mount<typeof WorldInfoMemberStory>(MEMBER_STORY, { bookId, context: false });
  const stamps = component.locator('[data-slot="list-row-meta"]');
  await expect(stamps).toHaveCount(entries.length);
  // Each meta is the bare compact stamp of one entry's own edit time, with no lead word, which reads as code beside a lead: the printed set
  // is the entries' set, one stamp each.
  const printed = await stamps.allTextContents();
  expect(printed.toSorted()).toEqual(entries.map((entry) => VIEWER_TIME.formatRelativeCompact(entry.updatedAt)).toSorted());
  for (const stamp of await stamps.all()) {
    await expect(stamp).toHaveText(/^\S+$/u);
    await expect(stamp).not.toContainText(EDITED_STAMP_LEAD);
  }
});

test("an open entry says when it was made and, once it has been edited since, when", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  const book = await caller.worldInfo.createBook({ input: createBookSchema.parse({ name: "Ledger" }) });
  const made = await caller.worldInfo.createEntry({ bookId: book.id, input: createEntrySchema.parse({ title: "Harbor", content: "A harbor." }) });
  root.clock.advance(MS_PER_DAY * 3);
  const edited = await caller.worldInfo.updateEntry({ entryId: made.id, input: { content: "A loud harbor." } });
  expect(edited.createdAt).toBe(made.createdAt);
  expect(edited.updatedAt).toBeGreaterThan(edited.createdAt);
  await routeTrpc(page, serveCorpusProcedures(caller, MEMBER_PROCEDURES));
  const component = await mount<typeof WorldInfoMemberStory>(MEMBER_STORY, { bookId: book.id, entryId: made.id, context: false });

  const header = component.locator('[data-slot="world-info-member-editor"]');
  await expect(header).toContainText(`${CREATED_STAMP_LEAD} ${VIEWER_TIME.formatRelative(edited.createdAt)}`);
  await expect(header).toContainText(`${EDITED_STAMP_LEAD} ${VIEWER_TIME.formatRelative(edited.updatedAt)}`);
});
