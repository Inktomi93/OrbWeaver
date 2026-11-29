// Macro rendering, authoring metadata and registration share this directory door (D15).
// Implementation-only helpers and bookkeeping remain in their owning modules.

export { diagnoseMacros } from "./authoring.ts";
export { macroTextInvalidatesCache, macroTextReadsRetrieval } from "./cache-safety.ts";
export { neutralizeMacros, neutralizeSplice, swapIdentityMacros } from "./content.ts";
export {
  createMacroContext,
  globalMacroRegistry,
  type MacroRenderOutcome,
  type ProcessMacroOptions,
  processMacros,
  processMacrosOutcome,
} from "./engine.ts";
export { unknownMacroMessage } from "./evaluator.ts";
export { queryMacros } from "./metadata.ts";
// MACRO_NAME_RE: the fully-anchored macro-name shape — user-macro registration + the contracts-side
// authoring schema both validate against it (one vocabulary with the parser's identifier scan).
export { holdTornMacro, MACRO_NAME_RE, type MacroRun, scanMacroRuns, stripComments } from "./parser.ts";
export type { RandomSource } from "./prng.ts";
export { createDefaultRegistry, createNamesOnlyRegistry, createVolatileOnlyRegistry } from "./registry.ts";
export type {
  RowCharacterName,
  RowMacroNameContext,
  RowMacroStamps,
  RowPersonaName,
} from "./row-macros.ts";
// The chat-history row resolver (Chat-Macro-Resolution.md §2) — the ONE atom server ASSEMBLE + client
// DISPLAY both call so they cannot diverge. Composes `processMacros` (`./engine`).
export { resolveRowMacros } from "./row-macros.ts";
export type {
  MacroArgType,
  MacroCategory,
  MacroContext,
  MacroDiagnostic,
  MacroEnv,
  MacroFreeze,
  MacroMetadata,
  MacroRegistry,
  MacroSourceKind,
  MacroSourceOf,
  MacroSourceRef,
  MacroSpan,
  VarOp,
} from "./types.ts";
// MACRO_FLAG_DEFS: the ONE reserved-flags vocabulary — the parser derives from it, the macro
// browser documents from it.
export { MACRO_ARG_TYPES, MACRO_CARD_FIELDS, MACRO_DIAGNOSTIC_CODES, MACRO_DIAGNOSTIC_SEVERITIES, MACRO_FLAG_DEFS, MACRO_SOURCE_KINDS } from "./types.ts";
// The typed-input fold: preset/game-authored user macros as first-class registry entries + the typed
// choice-block input vocabulary and its pure values-bag resolution (random-pick draws freeze-at-commit).
export {
  findOffVocabularyPicks,
  type OffVocabularyPick,
  type RejectedUserMacro,
  registerUserMacros,
  resolveUserMacroInputs,
  USER_MACRO_INPUT_KINDS,
  USER_MACRO_NAME_COLLISION_REASON,
  type UserMacroDef,
  type UserMacroInputDef,
  type UserMacroInputKind,
  type UserMacroInputValue,
  userMacroToggleDefaultsOn,
} from "./user-macros.ts";
// D46 runtime variable delta model: the ordered op the mutation handlers record + the shared apply/fold.
export { foldVarOps, parseCompleteInteger } from "./variables.ts";
