// The edit-plane chat triggers fire their rules from the real verbs, and a rule whose own write raises its own
// trigger does not re-fire itself: the write carries the rule's child cascade depth onto the event.
// @subject packages/server/src/domain/automation/substrate/fact-resolver.ts
// @subject packages/server/src/domain/automation/engine/lore-write.ts
// @subject packages/server/src/domain/automation/engine/arm-executors.ts

import type { ChatTriggerType } from "@orb/contracts/automation";
import { createCharacterSchema } from "@orb/contracts/character";
import { AUTOMATION_DEPTH_HARD_CAP } from "@orb/contracts/chat";
import { createBookSchema, createEntrySchema } from "@orb/contracts/world-info";
import type { MessageId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  makeAssetBytes,
  readRoomCanon,
  seedCorpusConnections,
} from "@orb/testkit/node/composed";
import { enabledRule } from "../runtime.fixtures.ts";

const EDIT_PLANE_TRIGGERS = [
  "messageHidden",
  "messagesDeleted",
  "chatUpdated",
  "wiEntryAttached",
  "wiEntryDetached",
] as const satisfies readonly ChatTriggerType[];
type EditPlaneTrigger = (typeof EDIT_PLANE_TRIGGERS)[number];

interface Room {
  readonly root: ServerTestHarness;
  readonly chatId: Awaited<ReturnType<ServerTestHarness["services"]["chat"]["startChat"]>>["chat"]["id"];
  readonly bookId: Awaited<ReturnType<ServerTestHarness["services"]["worldInfo"]["createBook"]>>["id"];
}

// The room opens on its card's greeting, so it holds one canon slot without a model turn.
async function roomWithBook(root: ServerTestHarness): Promise<Room> {
  const principal = await root.principalFor(root.ownerId);
  const card = await root.services.character.create({
    principal,
    input: createCharacterSchema.parse({ handle: "keeper", name: "Keeper", description: "Keeps the ledger.", greetings: [{ text: "The ledger opens." }] }),
  });
  const { chat } = await root.services.chat.startChat({ principal, characterIds: [card.id], opening: "first-message" });
  const book = await root.services.worldInfo.createBook({ principal, input: createBookSchema.parse({ name: "Ledger" }) });
  await root.services.worldInfo.attachToChat({ principal, chatId: chat.id, bookId: book.id });
  return { root, chatId: chat.id, bookId: book.id };
}

async function greetingSlot(room: Room): Promise<MessageId> {
  const principal = await room.root.principalFor(room.root.ownerId);
  const greeting = (await readRoomCanon(room.root, principal, room.chatId)).at(0);
  if (greeting === undefined) {
    throw new Error("the room opened with no greeting slot");
  }
  return greeting.id;
}

// Each act is a human's, through the verb the room's UI calls.
const HUMAN_ACTS: Record<EditPlaneTrigger, (room: Room) => Promise<void>> = {
  messageHidden: async (room) => {
    const principal = await room.root.principalFor(room.root.ownerId);
    await room.root.services.chat.setMessageHidden({ principal, chatId: room.chatId, messageId: await greetingSlot(room), hidden: true });
  },
  messagesDeleted: async (room) => {
    const principal = await room.root.principalFor(room.root.ownerId);
    await room.root.services.chat.deleteMessages({ principal, chatId: room.chatId, messageIds: [await greetingSlot(room)] });
  },
  chatUpdated: async (room) => {
    const principal = await room.root.principalFor(room.root.ownerId);
    await room.root.services.chat.updateTitle({ principal, chatId: room.chatId, title: "The renamed ledger" });
  },
  wiEntryAttached: async (room) => {
    const principal = await room.root.principalFor(room.root.ownerId);
    await room.root.services.worldInfo.createEntry({
      principal,
      bookId: room.bookId,
      input: createEntrySchema.parse({ title: "Harbor", content: "It floods." }),
    });
  },
  wiEntryDetached: async (room) => {
    const principal = await room.root.principalFor(room.root.ownerId);
    const entry = await room.root.services.worldInfo.createEntry({
      principal,
      bookId: room.bookId,
      input: createEntrySchema.parse({ title: "Tide", content: "It ebbs." }),
    });
    await room.root.services.worldInfo.removeEntry({ principal, entryId: entry.id });
  },
};

test.for(EDIT_PLANE_TRIGGERS)("a human %s fires its rule at depth zero", async (trigger) => {
  await using root = await createServerHarness();
  const principal = await root.principalFor(root.ownerId);
  const room = await roomWithBook(root);
  const rule = await enabledRule(root, {
    chatId: room.chatId,
    name: "Counts the act",
    trigger: { bus: "chat", type: trigger },
    actions: [{ type: "set_variable", scope: "global", key: "acts", op: "inc" }],
  });
  await HUMAN_ACTS[trigger](room);
  await root.settleBackground();
  expect(await root.services.automation.getGlobalVariable({ principal, key: "acts" })).toBe("1");
  expect((await root.services.automation.listFires({ principal, ruleId: rule.id })).map((fire) => fire.outcome)).toEqual(["fired"]);
});

// No rule arm hides a message, so the act's depth reaches the resolver only on the event. The greeting slot the event
// names is a depth-0 row, which is what a resolver reading the slot instead of the event would report.
async function hideEventAt(room: Room, automationDepth: number): Promise<void> {
  await room.root.services.automation.handleEvent({ type: "messageHidden", chatId: room.chatId, messageId: await greetingSlot(room), automationDepth });
  await room.root.settleBackground();
}

test("a messageHidden event at depth one is held back from a rule that did not opt in, whatever depth the slot carries", async () => {
  await using root = await createServerHarness();
  const principal = await root.principalFor(root.ownerId);
  const room = await roomWithBook(root);
  const rule = await enabledRule(root, {
    chatId: room.chatId,
    name: "Counts the act",
    trigger: { bus: "chat", type: "messageHidden" },
    actions: [{ type: "set_variable", scope: "global", key: "acts", op: "inc" }],
  });
  await hideEventAt(room, 1);
  expect(await root.services.automation.listFires({ principal, ruleId: rule.id })).toEqual([]);
  // The positive control: the same rule on the same slot fires once the act is a human's.
  await hideEventAt(room, 0);
  expect((await root.services.automation.listFires({ principal, ruleId: rule.id })).map((fire) => fire.outcome)).toEqual(["fired"]);
});

test("a messageHidden event at the hard depth cap is refused for a rule that opted in", async () => {
  await using root = await createServerHarness();
  const principal = await root.principalFor(root.ownerId);
  const room = await roomWithBook(root);
  const rule = await enabledRule(root, {
    chatId: room.chatId,
    name: "Counts the act",
    trigger: { bus: "chat", type: "messageHidden" },
    matchAutomationEvents: true,
    actions: [{ type: "set_variable", scope: "global", key: "acts", op: "inc" }],
  });
  await hideEventAt(room, AUTOMATION_DEPTH_HARD_CAP);
  expect((await root.services.automation.listFires({ principal, ruleId: rule.id })).map((fire) => fire.outcome)).toEqual(["depth_refused"]);
  // The positive control: one step under the cap, the same rule fires.
  await hideEventAt(room, AUTOMATION_DEPTH_HARD_CAP - 1);
  expect((await root.services.automation.listFires({ principal, ruleId: rule.id })).map((fire) => fire.outcome).toSorted()).toEqual(["depth_refused", "fired"]);
});

async function selfFeedingLoreRule(room: Room, matchAutomationEvents: boolean): Promise<Awaited<ReturnType<typeof enabledRule>>> {
  return await enabledRule(room.root, {
    chatId: room.chatId,
    name: "Writes lore when lore lands",
    trigger: { bus: "chat", type: "wiEntryAttached" },
    matchAutomationEvents,
    // A loop past the depth guard would stop here instead of running for the whole hour.
    maxFiresPerHour: 6,
    actions: [
      { type: "insert_world_info_entry", bookId: room.bookId, entryKey: "echo", keys: ["echo"], contentTemplate: "The rule's own note.", confirmFirst: false },
    ],
  });
}

test("a lore rule on wiEntryAttached does not re-fire on the entry it writes", async () => {
  await using root = await createServerHarness();
  const principal = await root.principalFor(root.ownerId);
  const room = await roomWithBook(root);
  const rule = await selfFeedingLoreRule(room, false);
  await HUMAN_ACTS.wiEntryAttached(room);
  await root.settleBackground();
  // The positive control: the rule fired once on the human act and its write landed.
  expect((await root.services.worldInfo.listEntries({ principal, bookId: room.bookId })).map((entry) => entry.content).toSorted()).toEqual([
    "It floods.",
    "The rule's own note.",
  ]);
  expect((await root.services.automation.listFires({ principal, ruleId: rule.id })).map((fire) => fire.outcome)).toEqual(["fired"]);
});

test("a lore rule that opts into automation events climbs to the hard depth cap and stops", async () => {
  await using root = await createServerHarness();
  const principal = await root.principalFor(root.ownerId);
  const room = await roomWithBook(root);
  const rule = await selfFeedingLoreRule(room, true);
  await HUMAN_ACTS.wiEntryAttached(room);
  await root.settleBackground();
  const outcomes = (await root.services.automation.listFires({ principal, ruleId: rule.id })).map((fire) => fire.outcome);
  expect(outcomes.toSorted()).toEqual([...Array.from({ length: AUTOMATION_DEPTH_HARD_CAP }, () => "fired"), "depth_refused"].toSorted());
});

const PLATE = "Harbor plate";
const PNG = "image/png";

test("a background rule on chatUpdated does not re-fire on the background it sets", async () => {
  // The quiet pick answers the one library name, so every fire the rule gets reaches the write.
  const physical = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: PLATE,
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  await using root = await createServerHarness({ providerFetch: physical.execute });
  const principal = await root.principalFor(root.ownerId);
  await seedCorpusConnections(root, principal);
  const plate = await root.services.assets.store({
    automationDepth: 0,
    principal,
    bytes: makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)),
    kind: "background",
    mime: PNG,
    enforceMagic: true,
  });
  await root.services.settings.updateUserSettingsSection({
    principal,
    input: {
      section: "appearance",
      patch: { backgroundLibrary: [{ entryId: "harbor", assetId: plate.assetId, assetHash: plate.hash, mime: PNG, name: PLATE }] },
    },
  });
  const room = await roomWithBook(root);
  const rule = await enabledRule(root, {
    chatId: room.chatId,
    name: "Repaints on any room change",
    trigger: { bus: "chat", type: "chatUpdated" },
    maxFiresPerHour: 6,
    actions: [{ type: "set_chat_background", confirmFirst: false }],
  });
  await HUMAN_ACTS.chatUpdated(room);
  await root.settleBackground();
  // The positive control: the rule fired on the rename and its write landed on the room.
  expect((await root.services.chat.getChat({ principal, chatId: room.chatId })).background).toMatchObject({ kind: "asset", assetId: plate.assetId });
  expect((await root.services.automation.listFires({ principal, ruleId: rule.id })).map((fire) => fire.outcome)).toEqual(["fired"]);
});
