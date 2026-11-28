// The entry editor tells the host which chat messages an automation rule distilled the entry from, so a rule-written entry can be
// traced back to the stretch of play it came from; an entry no rule wrote from a chat says nothing of the kind.
// @subject packages/client/src/features/world-info/components/entry-editor.tsx

import { createBookSchema } from "@orb/contracts/world-info";
import type { WorldBookId, WorldEntryId } from "@orb/kit/ids";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { WORLD_INFO_ENTRY_SOURCE_NAME, WORLD_INFO_ENTRY_TITLE_NAME, worldInfoEntrySpanText } from "#client/features/world-info/lib/world-info-names.ts";
import type { WorldInfoMemberStory } from "./_member-stories.tsx";

const STORY = "tests/client/features/world-info/surfaces/_member-stories/WorldInfoMemberStory";
const PROCEDURES = [
  "worldInfo.listBooksWithUsage",
  "worldInfo.listAttachmentsForBook",
  "worldInfo.listGlobal",
  "persona.list",
  "worldInfo.getBook",
  "worldInfo.listEntries",
  "worldInfo.updateEntry",
  "settings.getUserSettings",
] as const;
const SPAN = { fromSeq: 12, throughSeq: 47 } as const;
const HAND_TITLE = "hand-written";
const RULE_TITLE = "auto/rule:s12.the-gate";

type Root = Awaited<ReturnType<typeof createCorpusHarness>>;

/** A book holding one entry a rule wrote from a chat span, through the machine-writer upsert, and one written by hand. */
async function seedBook(root: Root): Promise<{ readonly bookId: WorldBookId; readonly ruled: WorldEntryId; readonly hand: WorldEntryId }> {
  const principal = await root.principalFor(root.ownerId);
  const caller = await root.internalCallerFor(root.ownerId);
  const book = await root.services.worldInfo.createBook({ principal, input: createBookSchema.parse({ name: "Gate lore" }) });
  await root.services.worldInfo.upsertEntries({
    principal,
    bookId: book.id,
    automationDepth: 0,
    entries: [{ title: RULE_TITLE, keys: ["gate"], content: "The gate is warded.", span: SPAN }],
  });
  await caller.worldInfo.createEntry({ bookId: book.id, input: { title: HAND_TITLE, content: "The gate is old." } });
  const entries = await caller.worldInfo.listEntries({ bookId: book.id });
  const ruled = entries.find((entry) => entry.title === RULE_TITLE);
  const hand = entries.find((entry) => entry.title === HAND_TITLE);
  if (ruled === undefined || hand === undefined) {
    throw new Error("The book must hold both the rule's entry and the hand-written one");
  }
  return { bookId: book.id, ruled: ruled.id, hand: hand.id };
}

test("an entry a rule distilled from the chat names the message range it came from", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const { bookId, ruled } = await seedBook(root);
  await routeTrpc(page, serveCorpusProcedures(await root.internalCallerFor(root.ownerId), PROCEDURES));

  const component = await mount<typeof WorldInfoMemberStory>(STORY, { bookId, entryId: ruled, context: false });
  await expect(component.getByRole("group", { name: WORLD_INFO_ENTRY_SOURCE_NAME, exact: true })).toContainText(
    worldInfoEntrySpanText(SPAN.fromSeq, SPAN.throughSeq),
  );
});

test("a hand-written entry in the same book opens without a source note", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const { bookId, hand } = await seedBook(root);
  await routeTrpc(page, serveCorpusProcedures(await root.internalCallerFor(root.ownerId), PROCEDURES));

  const component = await mount<typeof WorldInfoMemberStory>(STORY, { bookId, entryId: hand, context: false });
  await expect(component.getByRole("textbox", { name: WORLD_INFO_ENTRY_TITLE_NAME, exact: true })).toHaveValue(HAND_TITLE);
  await expect(component.getByRole("group", { name: WORLD_INFO_ENTRY_SOURCE_NAME, exact: true })).toHaveCount(0);
});
