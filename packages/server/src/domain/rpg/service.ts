// domain/rpg — COMPOSITION ROOT: wires the lite verbs (§4.4) over one shared `RpgContext` (zero logic of its
// own — see contract/service.ts for the `RpgContext` injected-op seam + the `RpgService` verb contract). The
// verbs are grouped by concern (game/quest/journal/checkpoint/read) + the single-verb files
// (patch-sheet/edit-snapshot/patch-actor/dismiss-actor/promote-actor/roll-dice); each `create<Verb>` factory
// closes over the ctx and returns its slice.

import { buildTrackerView } from "./chat-ops/tracker-view.ts";
import { createRpgContext } from "./context.ts";
import type { RpgAssemblyContext, RpgService } from "./contract/service.ts";
import { createCreateCheckpoint, createListCheckpoints, createRestoreCheckpoint } from "./verbs/checkpoint/index.ts";
import { createDismissActor } from "./verbs/dismiss-actor.ts";
import { createEditSnapshot } from "./verbs/edit-snapshot.ts";
import { createCreateGame, createDetachDanglingPointer, createPopulateFromCharacter, createResyncFromStory, createUpdateConfig } from "./verbs/game/index.ts";
import { createAddJournalEntry, createDeleteJournalEntry, createEditJournalEntry } from "./verbs/journal/index.ts";
import { createPatchActor } from "./verbs/patch-actor.ts";
import { createPatchSheet } from "./verbs/patch-sheet.ts";
import { createPromoteActor } from "./verbs/promote-actor.ts";
import { createDeleteQuest, createEditQuestObjective, createUpsertQuest } from "./verbs/quest/index.ts";
import {
  createCountJournal,
  createGetConfigView,
  createGetGame,
  createGetTrackerView,
  createListJournal,
  createListTurnToolCalls,
  createRevealHidden,
} from "./verbs/read/index.ts";
import { createRollDice } from "./verbs/roll-dice.ts";

export function createRpgService(deps: RpgAssemblyContext): RpgService {
  const ctx = createRpgContext(deps);
  return {
    ...createCreateGame(ctx),
    ...createUpdateConfig(ctx),
    ...createDetachDanglingPointer(ctx),
    ...createResyncFromStory(ctx),
    ...createPopulateFromCharacter(ctx),
    ...createPatchSheet(ctx),
    ...createEditSnapshot(ctx),
    ...createPatchActor(ctx),
    ...createDismissActor(ctx),
    ...createPromoteActor(ctx),
    ...createUpsertQuest(ctx),
    ...createEditQuestObjective(ctx),
    ...createDeleteQuest(ctx),
    ...createAddJournalEntry(ctx),
    ...createEditJournalEntry(ctx),
    ...createDeleteJournalEntry(ctx),
    ...createCreateCheckpoint(ctx),
    ...createRestoreCheckpoint(ctx),
    ...createListCheckpoints(ctx),
    ...createRollDice(ctx),
    ...createGetGame(ctx),
    ...createGetTrackerView(ctx, { buildTrackerView }),
    ...createListJournal(ctx),
    ...createCountJournal(ctx),
    ...createListTurnToolCalls(ctx),
    ...createGetConfigView(ctx),
    ...createRevealHidden(ctx),
  };
}
