// One rule fire's cancel: it ends at shutdown, when its rule is deleted or disabled, and when its chat is deleted.
// A scope's controller lives only while a fire holds it, so the maps hold nothing between fires; ending a scope drops
// its controller, and the next fire of a re-enabled rule opens a fresh one.

import type { AutomationRuleId, ChatId } from "@orb/kit/ids";
import type { DispatchLifetime, DispatchLifetimes } from "../contract/ops.ts";

interface Held {
  readonly controller: AbortController;
  holders: number;
}

function holdIn<Key>(scopes: Map<Key, Held>, key: Key): Held {
  const held = scopes.get(key) ?? { controller: new AbortController(), holders: 0 };
  held.holders += 1;
  scopes.set(key, held);
  return held;
}

function release<Key>(scopes: Map<Key, Held>, key: Key, held: Held): void {
  held.holders -= 1;
  if (held.holders === 0 && scopes.get(key) === held) {
    scopes.delete(key);
  }
}

function end<Key>(scopes: Map<Key, Held>, key: Key): void {
  scopes.get(key)?.controller.abort();
  scopes.delete(key);
}

export function createDispatchLifetimes(backgroundSignal: AbortSignal): DispatchLifetimes {
  const rules = new Map<AutomationRuleId, Held>();
  const chats = new Map<ChatId, Held>();
  return {
    open: ({ ruleId, chatId }): DispatchLifetime => {
      const rule = holdIn(rules, ruleId);
      const chat = chatId === null ? null : holdIn(chats, chatId);
      const signals = [backgroundSignal, rule.controller.signal, ...(chat === null ? [] : [chat.controller.signal])];
      return {
        signal: AbortSignal.any(signals),
        [Symbol.dispose]: (): void => {
          release(rules, ruleId, rule);
          if (chatId !== null && chat !== null) {
            release(chats, chatId, chat);
          }
        },
      };
    },
    endRule: (ruleId): void => end(rules, ruleId),
    endChat: (chatId): void => end(chats, chatId),
  };
}
