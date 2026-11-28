// A chat-scoped rule on the domain bus that writes lore does not re-fire on its own write: the lore write carries the
// rule's child cascade depth onto `world-info.updated`, and the resolver reads it back.
// @subject packages/server/src/domain/automation/substrate/fact-resolver.ts
// @subject packages/server/src/domain/world-info/verbs/entries/upsert-entries.ts
// @subject packages/server/src/domain/automation/engine/lore-write.ts

import { AUTOMATION_DEPTH_HARD_CAP } from "@orb/contracts/chat";
import { createBookSchema, createEntrySchema } from "@orb/contracts/world-info";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import { enabledRule } from "../runtime.fixtures.ts";

const NOTE = "The rule's own note.";

interface Room {
  readonly root: ServerTestHarness;
  readonly chatId: Awaited<ReturnType<ServerTestHarness["services"]["chat"]["startChat"]>>["chat"]["id"];
  readonly bookId: Awaited<ReturnType<ServerTestHarness["services"]["worldInfo"]["createBook"]>>["id"];
}

async function roomWithBook(root: ServerTestHarness): Promise<Room> {
  const principal = await root.principalFor(root.ownerId);
  const { chat } = await root.services.chat.startChat({ principal, characterIds: [], opening: "none" });
  const book = await root.services.worldInfo.createBook({ principal, input: createBookSchema.parse({ name: "Ledger" }) });
  await root.services.worldInfo.attachToChat({ principal, chatId: chat.id, bookId: book.id });
  return { root, chatId: chat.id, bookId: book.id };
}

async function loreRuleOnTheDomainBus(room: Room, matchAutomationEvents: boolean): Promise<Awaited<ReturnType<typeof enabledRule>>> {
  return await enabledRule(room.root, {
    chatId: room.chatId,
    name: "Writes lore when a book changes",
    trigger: { bus: "domain", type: "world-info.updated" },
    matchAutomationEvents,
    // A loop past the depth guard would stop here instead of running for the whole hour.
    maxFiresPerHour: 6,
    actions: [{ type: "insert_world_info_entry", bookId: room.bookId, entryKey: "echo", keys: ["echo"], contentTemplate: NOTE, confirmFirst: false }],
  });
}

async function humanWritesLore(room: Room): Promise<void> {
  const principal = await room.root.principalFor(room.root.ownerId);
  await room.root.services.worldInfo.createEntry({
    principal,
    bookId: room.bookId,
    input: createEntrySchema.parse({ title: "Harbor", content: "It floods." }),
  });
  await room.root.settleBackground();
}

test("a chat-scoped domain-bus lore rule fires once on a human edit and not on its own write", async () => {
  await using root = await createServerHarness();
  const principal = await root.principalFor(root.ownerId);
  const room = await roomWithBook(root);
  const rule = await loreRuleOnTheDomainBus(room, false);
  await humanWritesLore(room);
  // The positive control: the rule fired on the human edit and its write landed, so the single fire is a suppressed
  // cascade event, not a rule that never matched.
  expect((await root.services.worldInfo.listEntries({ principal, bookId: room.bookId })).map((entry) => entry.content).toSorted()).toEqual(
    ["It floods.", NOTE].toSorted(),
  );
  expect((await root.services.automation.listFires({ principal, ruleId: rule.id })).map((fire) => fire.outcome)).toEqual(["fired"]);
});

test("the same rule opted into automation events climbs to the hard depth cap and stops", async () => {
  await using root = await createServerHarness();
  const principal = await root.principalFor(root.ownerId);
  const room = await roomWithBook(root);
  const rule = await loreRuleOnTheDomainBus(room, true);
  await humanWritesLore(room);
  const outcomes = (await root.services.automation.listFires({ principal, ruleId: rule.id })).map((fire) => fire.outcome);
  expect(outcomes.toSorted()).toEqual([...Array.from({ length: AUTOMATION_DEPTH_HARD_CAP }, () => "fired"), "depth_refused"].toSorted());
});
