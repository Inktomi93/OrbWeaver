// The roster-preset seam (D61 B6 — saved parties; D170).
// Built AFTER chat: `applyToChat` drives chat's OWN host-gated verbs (addCharacterToChat / setSeatKnobs /
// setGroupConfig) plus chat's own `requireHost` guard — ONE authority home, wired here so the domain
// never sideways-imports chat at runtime. The two ownership belts (member characters, anchor persona) are
// the owning domains' own reads; the present-seat classification pre-read is chat's roster read, a pure
// classification read whose subject the calling verb already host-gated.

import type { DatabaseHandle } from "@orb/db/wiring";
import type { IdSource } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import type { Clock } from "@orb/kit/time";
import type { AutomationService } from "#domain/automation";
import { resolveChatRulePresetKnobs } from "#domain/automation";
import { createOwnedCharacterIds } from "#domain/character";
import type { ChatService } from "#domain/chat";
import { createWiredChatGuards, loadPresentCharacterSeats } from "#domain/chat";
import { createPersonaOwned } from "#domain/persona";
import type { RosterPresetAssemblyContext, RosterPresetService } from "#domain/roster-preset";
import { createRosterPresetService } from "#domain/roster-preset";
import type { AuditWiring } from "#foundation/observability";
import type { EmitUserEvent } from "#src/ports/character.needs.ts";
import type { Can } from "#src/ports/guards.ts";
import { minter } from "../contract/minter.ts";

interface RosterPresetComposeInput {
  readonly idSource: IdSource;
  readonly db: DatabaseHandle;
  readonly now: Clock;
  readonly audit: AuditWiring["log"];
  readonly emitUserEvent: EmitUserEvent;
  readonly can: Can;
  readonly chat: ChatService;
  readonly automation: AutomationService;
}

export function buildRosterPreset(input: RosterPresetComposeInput): RosterPresetService {
  const { db, now, audit, emitUserEvent, can, chat, automation } = input;
  const chatGuards = createWiredChatGuards({ db, can });
  const ctx: RosterPresetAssemblyContext = {
    db,
    now,
    newRosterPresetId: minter(ID_PREFIX.rosterPreset, input.idSource),
    audit,
    emitUserEvent,
    // The owned subset of `characterIds` — the FK proves existence, never ownership, so the producer
    // verb gates through this read (D18/D20).
    verifyCharactersOwned: createOwnedCharacterIds(db),
    verifyPersonaOwned: createPersonaOwned(db),
    chat: {
      addCharacterToChat: chat.addCharacterToChat,
      setSeatKnobs: chat.setSeatKnobs,
      setGroupConfig: chat.setGroupConfig,
      // Chat's OWN guard — a stranger and a dead room collapse to the same leak-free NOT_FOUND. Runs
      // BEFORE any target-room read inside applyToChat (the roster-intersection-oracle closure).
      requireHost: async (principal, chatId) => chatGuards.requireHost(principal, chatId),
      // The added-vs-alreadyPresent classification pre-read: PRESENT character seats only (leftSeq NULL
      // — a departed seat re-adds fresh, era-per-row). Runs strictly AFTER the host gate above.
      listPresentCharacterSeats: (chatId) => loadPresentCharacterSeats(db, chatId),
    },
    // B10's rules rider — automation's OWN front-door verbs (every write host-gated inside automation;
    // the ONE rule write path stays automation's) + its exported capture belt. The same sanctioned
    // shape as the chat ops above.
    automation: {
      createRuleFromPreset: automation.createRuleFromPreset,
      deleteRule: automation.deleteRule,
      listRulePresets: automation.listRulePresets,
      listRules: automation.listRules,
      setRuleEnabled: automation.setRuleEnabled,
      resolveChatRulePresetKnobs,
    },
  };
  return createRosterPresetService(ctx);
}
