// Every trigger a familiar may offer resolves a cascade depth through the production fact resolver, so the
// hand-kept empty `TRIGGERS_WITHOUT_CASCADE_DEPTH` list keeps its claim. A trigger added to either tuple with no
// depth branch fails here, not silently in a rule cascade: the case table is compared against
// `BUDDY_OFFERED_TRIGGERS`, and each case asserts the exact depth the dispatch gate reads (never just "not null").
// The same table also pins `RULE_TRIGGER_TEACHING` to the fact the resolver actually produces: a field renamed in
// either the teaching or the resolver is red here, where a predicate written from the teaching would otherwise
// silently never match.
// @subject packages/server/src/domain/automation/substrate/fact-resolver.ts
// @subject packages/contracts/src/automation/teaching.ts
// @subject packages/contracts/src/buddy/index.ts

import type { TriggerFact } from "@orb/contracts/automation";
import { RULE_TRIGGER_TEACHING } from "@orb/contracts/automation";
import { BUDDY_OFFERED_TRIGGERS } from "@orb/contracts/buddy";
import type { ChatBusEvent, TurnOrigin } from "@orb/contracts/chat";
import type { DomainEvent } from "@orb/contracts/events";
import type { ProviderId } from "@orb/contracts/inference";
import { VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { castId, createIdSource, ID_PREFIX } from "@orb/kit/ids";
import type { AutomationOps } from "@orb/server/domain/automation";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { resolveTrigger } from "#server/domain/automation/substrate/fact-resolver.ts";

// The three depth sources, kept apart so a branch that hardcodes 0 shows against the one that reads canon.
const HUMAN_PLANE_DEPTH = 0;
const SLOT_DEPTH = 3;
const CARRIED_DEPTH = 4;

const ids = createIdSource(createSeededIds().next);
const chatId = ids.typeId(ID_PREFIX.chat);
const messageId = ids.typeId(ID_PREFIX.message);
const turnId = ids.typeId(ID_PREFIX.chatTurn);
const characterId = ids.typeId(ID_PREFIX.character);
const personaId = ids.typeId(ID_PREFIX.persona);
const worldEntryId = ids.typeId(ID_PREFIX.worldEntry);
const worldBookId = ids.typeId(ID_PREFIX.worldBook);
const assetId = ids.typeId(ID_PREFIX.asset);
const variantId = ids.typeId(ID_PREFIX.messageVariant);

const MESSAGE_FACT: NonNullable<TriggerFact["message"]> = {
  // The fact crosses to the sandbox as bare text, so the wire id is the branded id's string, never the brand.
  id: String(messageId),
  role: "assistant",
  authorUserId: null,
  characterId: null,
  seq: 1,
  content: "a committed reply",
};

/** A resolver op double: the two reads the fact resolver makes are real; every other member throws if reached. */
const unread = (name: string) => (): never => {
  throw new Error(`the fact resolver read ${name}, which this case does not supply`);
};

function resolverOps(turnOrigin: TurnOrigin | null): AutomationOps {
  return {
    chat: {
      getMessageFact: async (_chatId, requested) => ({ ...MESSAGE_FACT, id: String(requested) }),
      getTurnOrigin: async () => turnOrigin,
      readVariables: unread("chat.readVariables"),
      readChoicePicks: unread("chat.readChoicePicks"),
      resolveViewerVisibility: unread("chat.resolveViewerVisibility"),
      applyVariableOps: unread("chat.applyVariableOps"),
      listBackgroundChoices: unread("chat.listBackgroundChoices"),
      resolveChatProse: unread("chat.resolveChatProse"),
      setChatBackground: unread("chat.setChatBackground"),
      requestTurn: unread("chat.requestTurn"),
    },
    worldInfo: { upsertEntries: unread("worldInfo.upsertEntries") },
    notifications: { emit: unread("notifications.emit") },
    imagery: { generatePicture: unread("imagery.generatePicture") },
    tools: { isToolDrivableBy: unread("tools.isToolDrivableBy"), runTool: unread("tools.runTool") },
    recordHatchFire: unread("recordHatchFire"),
    summarizeQuiet: unread("summarizeQuiet"),
  };
}

interface TriggerCase {
  readonly trigger: (typeof BUDDY_OFFERED_TRIGGERS)[number];
  readonly event: ChatBusEvent | DomainEvent;
  /** The depth the dispatch gate reads for this event, given the ops below. */
  readonly depth: number;
}

// One representative event per offered trigger. A slot-reading member names a live slot (the ops return
// SLOT_DEPTH); a member that carries its depth on the event states CARRIED_DEPTH; a human-plane or slotless
// member resolves 0.
const CASES: readonly TriggerCase[] = [
  { trigger: "chatOpened", event: { type: "chatOpened", chatId }, depth: HUMAN_PLANE_DEPTH },
  { trigger: "messageCommitted", event: { type: "messageCommitted", chatId, messageId }, depth: SLOT_DEPTH },
  { trigger: "messageEdited", event: { type: "messageEdited", chatId, messageId }, depth: SLOT_DEPTH },
  { trigger: "variantSelected", event: { type: "variantSelected", chatId, messageId }, depth: SLOT_DEPTH },
  {
    trigger: "turnStarted",
    event: {
      type: "turnStarted",
      chatId,
      turnId,
      intent: "send",
      api: "chat-completions",
      provider: castId<ProviderId>(VLLM_PROVIDER_ID),
      model: "test-model",
      speakerCharacterId: null,
      targetMessageId: messageId,
    },
    depth: SLOT_DEPTH,
  },
  { trigger: "turnCompleted", event: { type: "turnCompleted", chatId, turnId, intent: "send", messageId }, depth: SLOT_DEPTH },
  {
    trigger: "turnAborted",
    event: { type: "turnAborted", chatId, turnId, intent: "send", reason: "user", automationDepth: CARRIED_DEPTH },
    depth: CARRIED_DEPTH,
  },
  {
    trigger: "worldInfoActivated",
    event: { type: "worldInfoActivated", chatId, entryIds: [worldEntryId], automationDepth: CARRIED_DEPTH },
    depth: CARRIED_DEPTH,
  },
  { trigger: "personaSwitched", event: { type: "personaSwitched", chatId, from: null, to: personaId }, depth: HUMAN_PLANE_DEPTH },
  {
    trigger: "reactionsChanged",
    event: { type: "reactionsChanged", chatId, messageId, variantId, emoji: "👍", added: true },
    depth: HUMAN_PLANE_DEPTH,
  },
  { trigger: "messageHidden", event: { type: "messageHidden", chatId, messageId, automationDepth: CARRIED_DEPTH }, depth: CARRIED_DEPTH },
  { trigger: "messagesDeleted", event: { type: "messagesDeleted", chatId, messageIds: [messageId], automationDepth: CARRIED_DEPTH }, depth: CARRIED_DEPTH },
  { trigger: "chatUpdated", event: { type: "chatUpdated", chatId, automationDepth: CARRIED_DEPTH }, depth: CARRIED_DEPTH },
  {
    trigger: "wiEntryAttached",
    event: { type: "wiEntryAttached", chatId, surface: "chat", entryId: worldEntryId, scope: "always", automationDepth: CARRIED_DEPTH },
    depth: CARRIED_DEPTH,
  },
  {
    trigger: "wiEntryDetached",
    event: { type: "wiEntryDetached", chatId, surface: "chat", entryId: worldEntryId, automationDepth: CARRIED_DEPTH },
    depth: CARRIED_DEPTH,
  },
  { trigger: "chatCreated", event: { type: "chatCreated", chatId }, depth: HUMAN_PLANE_DEPTH },
  {
    trigger: "character.updated",
    event: { type: "character.updated", characterId, contentChanged: true, automationDepth: CARRIED_DEPTH },
    depth: CARRIED_DEPTH,
  },
  { trigger: "asset.created", event: { type: "asset.created", assetId, automationDepth: CARRIED_DEPTH }, depth: CARRIED_DEPTH },
  { trigger: "persona.updated", event: { type: "persona.updated", personaId }, depth: HUMAN_PLANE_DEPTH },
  {
    trigger: "world-info.updated",
    event: { type: "world-info.updated", bookId: worldBookId, automationDepth: CARRIED_DEPTH },
    depth: CARRIED_DEPTH,
  },
];

/** The dotted leaf paths under `event` that a resolved fact actually carries. An array and a null are leaves — both
 *  are values a predicate reads whole or `has()`-guards — while `bus`/`type` are the trigger's own discriminant, not
 *  payload fields of the shape `triggerFactPayloadSchema` describes, so the walk skips them at the top level. */
function factFieldPaths(fact: TriggerFact): string[] {
  const paths: string[] = [];
  const walk = (value: unknown, prefix: string): void => {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      paths.push(prefix);
      return;
    }
    for (const [key, child] of Object.entries(value)) {
      if (prefix === "" && (key === "bus" || key === "type")) {
        continue;
      }
      walk(child, prefix === "" ? key : `${prefix}.${key}`);
    }
  };
  walk(fact, "");
  return paths.toSorted();
}

test("the case table covers every trigger a familiar may offer, and every trigger it covers is offered", () => {
  expect(CASES.map(({ trigger }) => trigger).toSorted()).toEqual([...BUDDY_OFFERED_TRIGGERS].toSorted());
});

test("every familiar-offered trigger resolves the depth the dispatch gate reads", async () => {
  const ops = resolverOps({ automationDepth: SLOT_DEPTH });
  const mismatches: string[] = [];
  for (const { trigger, event, depth } of CASES) {
    // Positive control on the table itself: the event really is the trigger the case claims.
    expect({ trigger, eventType: event.type }).toEqual({ trigger, eventType: trigger });
    const resolved = await resolveTrigger(ops, event);
    if (resolved === null) {
      mismatches.push(`${trigger}: resolved no fact`);
    } else if (resolved.automationDepth !== depth) {
      mismatches.push(`${trigger}: resolved depth ${String(resolved.automationDepth)}, expected ${String(depth)}`);
    }
  }
  expect(mismatches).toEqual([]);
});

test("every familiar-offered trigger teaches exactly the field set its resolved fact carries", async () => {
  const ops = resolverOps({ automationDepth: SLOT_DEPTH });
  const mismatches: string[] = [];
  for (const { trigger, event } of CASES) {
    const resolved = await resolveTrigger(ops, event);
    if (resolved === null) {
      mismatches.push(`${trigger}: resolved no fact`);
      continue;
    }
    const taught = [...RULE_TRIGGER_TEACHING[trigger].fields].toSorted();
    const carried = factFieldPaths(resolved.fact);
    if (taught.join("\n") !== carried.join("\n")) {
      mismatches.push(`${trigger}: taught [${taught.join(", ")}], carried [${carried.join(", ")}]`);
    }
  }
  expect(mismatches).toEqual([]);
});

test("a slot-named event whose origin is gone fails closed, so a missing depth is never reported as a human act", async () => {
  // The same slot-reading trigger, against ops that answer "no such slot": null, not 0.
  expect(await resolveTrigger(resolverOps(null), { type: "messageCommitted", chatId, messageId })).toBeNull();
  expect(await resolveTrigger(resolverOps(null), { type: "turnCompleted", chatId, turnId, intent: "send", messageId })).toBeNull();
});
