// The `assembly/` entries the composition root injects. A verb may not import a named subsystem
// (`domain-substrate-mediates-subsystems`), another subsystem may not import this one (`domain-no-cross-subsystem`),
// and substrate does no I/O (`domain-substrate-no-io`), so `service.ts` hands this bundle to each verb, the engine and
// the substrate passes that run assembly. Each member is typed off its implementation so the two cannot drift; a
// consumer imports this type only, never a value.

import type { BuildTurnUserMacrosOp, NameWordsOp } from "../contract/assembly-macros.ts";
import type { assemblePrompt, assemblePromptWithSlices } from "./assemble.ts";
import type { buildAssemblyBudget } from "./budget.ts";
import type { buildHistoryBudget, contextLimitOf, fitCeilingTokens, fitHistoryToWindow, historyRoomTokens, historyTurnTokens } from "./history-budget.ts";
import type { buildTurnMacroContext, freezeVolatileMacros, macroRefusalsOf, previewActionText, renderMacros, resolveNudgeText } from "./macros.ts";
import type { resolvedSequenceBreakers, speakerNamesFrom, speakerNamesOf } from "./sampler-names.ts";
import type { shape, toShapeCanon } from "./shape.ts";
import type { shapeContextForSpeaker, speakerCue, voiceContextForSpeaker } from "./speaker-card.ts";
import type { buildShapeTrace } from "./trace.ts";
import type { loadCharacterCardLore, loadInheritedWorldBooks } from "./world-info/pool.ts";

/** The prompt BUILD, SHAPE and FIT entries, the macro passes and the lore reads of `assembly/`. */
export interface ChatAssemblyOps {
  /** The DRY sequence breakers as literal strings, rendered against the speaking turn's macro context. */
  readonly resolveSequenceBreakers: typeof resolvedSequenceBreakers;
  /** The room's character and user names, with their words, for a server's word list to leave alone. */
  readonly turnSpeakerNames: typeof speakerNamesOf;
  /** The names a turn states, from its characters' names and its persona's, read before the turn assembles. */
  readonly speakerNamesBeforeAssembly: typeof speakerNamesFrom;
  /** Names a side turn already holds, with their words, for a server's word list to leave alone. */
  readonly allowedNameWords: NameWordsOp;
  /** Render the prompt config against the immutable assemble context: the static and dynamic halves and splices. */
  readonly buildPrompt: typeof assemblePrompt;
  /** The card and code of each macro the engine refused while the prompt rendered. */
  readonly macroRefusalsOf: typeof macroRefusalsOf;
  /** BUILD plus the per-source budget attribution the host preview reads; the prompt is byte-identical. */
  readonly buildPromptWithSlices: typeof assemblePromptWithSlices;
  /** Group the BUILD slices and the fitted history into the host preview's per-source breakdown. */
  readonly buildAssemblyBudget: typeof buildAssemblyBudget;
  /** Scope, splice, squash and name-stamp the wire history, and compute the breakpoint. */
  readonly shapeTurn: typeof shape;
  /** The one canon-to-shape mapping the turn pipeline and the shape-trace preview share. */
  readonly toShapeCanon: typeof toShapeCanon;
  /** Project the shape stages and the breakpoint offset into the content-free host `ShapeTrace`. */
  readonly buildShapeTrace: typeof buildShapeTrace;
  /** The per-turn card-section shape for the active speaker, or every seated character under `narrator`. */
  readonly shapeContextForSpeaker: typeof shapeContextForSpeaker;
  /** Who speaks this turn, for every pass but the system block. */
  readonly voiceContextForSpeaker: typeof voiceContextForSpeaker;
  /** The speaker cue a turn carries when its round sent none and its system block does not name the speaker. */
  readonly speakerCue: typeof speakerCue;
  /** The turn-stage macro context for regex find and replace templates. */
  readonly buildTurnMacroContext: typeof buildTurnMacroContext;
  /** Freeze the volatile clock and PRNG macros in text at commit. */
  readonly freezeVolatileMacros: typeof freezeVolatileMacros;
  /** Render macros in text against a card and a section-appropriate persona. */
  readonly renderMacros: typeof renderMacros;
  /** One character's own world-info entry contents. */
  readonly loadCharacterCardLore: typeof loadCharacterCardLore;
  /** Eligible inherited book headers, read through the same boundary as the room's lore reads. */
  readonly loadInheritedWorldBooks: typeof loadInheritedWorldBooks;
  /** Render an unsteered trailing-user nudge template's macros on the steered guided template's path. */
  readonly resolveNudgeText: typeof resolveNudgeText;
  /** Render an action template against a bound chat for display, with fire-time policy. */
  readonly previewActionText: typeof previewActionText;
  /** The per-turn user-macro registries and draw record; `null` for the empty-defs fast path. */
  readonly buildTurnUserMacros: BuildTurnUserMacrosOp;
  /** Drop the oldest turns to fit the window; the offset from the end survives. */
  readonly fitHistory: typeof fitHistoryToWindow;
  /** What one history row costs the fit. */
  readonly historyTurnTokens: typeof historyTurnTokens;
  /** The most the history can cost beside the system prompt. */
  readonly historyRoomTokens: typeof historyRoomTokens;
  /** The one history budget the engine turn and the fit preview read. */
  readonly buildHistoryBudget: typeof buildHistoryBudget;
  /** Which limit the fit's room comes from, the model window or the preset cap. */
  readonly contextLimitOf: typeof contextLimitOf;
  /** The whole context the fit allows, reserve included, which both managed-compaction triggers read. */
  readonly fitCeiling: typeof fitCeilingTokens;
}
