// Every trigger a rule can watch resolves to a fact with a cascade depth, so the familiar may be offered it. The buddy's
// offered list drops a trigger whose fact carries none (`TRIGGERS_WITHOUT_CASCADE_DEPTH`), and that list is derived
// here from what the resolver yields for one event of each trigger, never copied: a trigger the resolver cannot
// resolve to a depth, and the list does not name, turns the equality red.
// @subject packages/server/src/domain/automation/substrate/fact-resolver.ts
// @subject packages/contracts/src/buddy/index.ts

import type { ChatAutomationReads, ChatTriggerType, DomainTriggerType } from "@orb/contracts/automation";
import { CHAT_TRIGGER_TYPES, DOMAIN_TRIGGER_TYPES } from "@orb/contracts/automation";
import { BUDDY_OFFERED_TRIGGERS } from "@orb/contracts/buddy";
import type { ChatBusEvent } from "@orb/contracts/chat";
import type { DomainEvent } from "@orb/contracts/events";
import { providerIdSchema } from "@orb/contracts/inference";
import { createIdSource, ID_PREFIX } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { AutomationOps } from "#server/domain/automation/contract/ops.ts";
import { resolveTrigger } from "#server/domain/automation/substrate/fact-resolver.ts";

type TriggerType = ChatTriggerType | DomainTriggerType;
type EventOf<T extends TriggerType> = Extract<ChatBusEvent | DomainEvent, { readonly type: T }>;

// A depth no event, slot or default shares, so a resolver that reads the wrong one shows.
const EVENT_DEPTH = 5;
const SLOT_DEPTH = 3;

test("the triggers a familiar is offered are exactly those whose resolved fact carries a cascade depth", async ({ ids }) => {
  const source = createIdSource(ids.next);
  const chatId = source.typeId(ID_PREFIX.chat);
  const messageId = source.typeId(ID_PREFIX.message);
  const entryId = source.typeId(ID_PREFIX.worldEntry);
  const turnId = source.typeId(ID_PREFIX.chatTurn);
  const provider = providerIdSchema.parse("vllm");
  // The injected chat reads the resolver is built on: a live slot, stamped with a depth no event carries.
  const reads = {
    getTurnOrigin: () => Promise.resolve({ automationDepth: SLOT_DEPTH }),
    getMessageFact: (_chat, id) => Promise.resolve({ id, role: "assistant", authorUserId: null, characterId: null, seq: 1, content: "text" }),
  } satisfies Pick<ChatAutomationReads, "getTurnOrigin" | "getMessageFact">;
  const ops = { chat: reads } as unknown as AutomationOps;

  // One event of each trigger, exhaustive by type: a trigger added without one fails the compiler.
  const events = {
    chatOpened: { type: "chatOpened", chatId },
    chatCreated: { type: "chatCreated", chatId },
    messageCommitted: { type: "messageCommitted", chatId, messageId },
    messageEdited: { type: "messageEdited", chatId, messageId },
    variantSelected: { type: "variantSelected", chatId, messageId },
    messageHidden: { type: "messageHidden", chatId, messageId, automationDepth: EVENT_DEPTH },
    messagesDeleted: { type: "messagesDeleted", chatId, messageIds: [messageId], automationDepth: EVENT_DEPTH },
    turnStarted: {
      type: "turnStarted",
      chatId,
      turnId,
      intent: "send",
      api: null,
      provider,
      model: "model",
      speakerCharacterId: null,
      targetMessageId: messageId,
    },
    turnCompleted: { type: "turnCompleted", chatId, turnId, intent: "send", messageId },
    turnAborted: { type: "turnAborted", chatId, turnId, intent: "send", reason: "user", automationDepth: EVENT_DEPTH },
    worldInfoActivated: { type: "worldInfoActivated", chatId, entryIds: [entryId], automationDepth: EVENT_DEPTH },
    personaSwitched: { type: "personaSwitched", chatId, from: null, to: source.typeId(ID_PREFIX.persona) },
    reactionsChanged: { type: "reactionsChanged", chatId, messageId, variantId: source.typeId(ID_PREFIX.messageVariant), emoji: "👍", added: true },
    chatUpdated: { type: "chatUpdated", chatId, automationDepth: EVENT_DEPTH },
    wiEntryAttached: { type: "wiEntryAttached", chatId, surface: "chat", entryId, scope: "always", automationDepth: EVENT_DEPTH },
    wiEntryDetached: { type: "wiEntryDetached", chatId, surface: "chat", entryId, automationDepth: EVENT_DEPTH },
    "character.updated": { type: "character.updated", characterId: source.typeId(ID_PREFIX.character), contentChanged: true, automationDepth: EVENT_DEPTH },
    "asset.created": { type: "asset.created", assetId: source.typeId(ID_PREFIX.asset), automationDepth: EVENT_DEPTH },
    "persona.updated": { type: "persona.updated", personaId: source.typeId(ID_PREFIX.persona) },
    "world-info.updated": { type: "world-info.updated", bookId: source.typeId(ID_PREFIX.worldBook), automationDepth: EVENT_DEPTH },
  } satisfies { readonly [T in TriggerType]: EventOf<T> };

  const triggers: readonly TriggerType[] = [...CHAT_TRIGGER_TYPES, ...DOMAIN_TRIGGER_TYPES];
  const withDepth: TriggerType[] = [];
  for (const trigger of triggers) {
    const resolved = await resolveTrigger(ops, events[trigger]);
    if (resolved !== null && Number.isInteger(resolved.automationDepth) && resolved.automationDepth >= 0) {
      withDepth.push(trigger);
    }
  }
  expect(BUDDY_OFFERED_TRIGGERS).toEqual(withDepth);

  // The positive control: the resolver reads the depth it is given, off the slot or off the event, never a default.
  expect(await resolveTrigger(ops, events.messageCommitted)).toMatchObject({ automationDepth: SLOT_DEPTH });
  expect(await resolveTrigger(ops, events.turnAborted)).toMatchObject({ automationDepth: EVENT_DEPTH });
});
