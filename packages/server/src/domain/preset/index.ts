// FRONT DOOR: the only legal external import. Cross-boundary shapes the views carry (PromptConfig,
// UserIntent, guided-action) are never re-exported here — callers import them from @orb/contracts/preset.

export type {
  PresetAssemblyContext,
  PresetService,
} from "./contract/service.ts";
export { createCopyPresetToUser } from "./persistence/handoff-copy-write.ts";
// A boot verb that reads or writes rows of every owner takes `BootDatabaseHandle`, which only boot mints (D335).
export { migrateProseSlotVocab } from "./persistence/migrate-prose-slot-vocab.ts";
// The Word lists library's two ops into the owner's presets: which presets name a list, and a rename's statements (D358).
export { createPresetsNamingWordList, createRenameWordListInPresets } from "./persistence/word-list-names.ts";
// The system default writes only the ownerless shared row, so it keeps the plain handle (D335).
export { ensureSystemDefaultPreset } from "./seed.ts";
export { createPresetService } from "./service.ts";
export { createLoadOptionalPreset } from "./substrate/optional-read.ts";
export { createExportPresets } from "./verbs/export.ts";
export { createImportPresets } from "./verbs/import.ts";
export { createReadOptionalPresetConfig } from "./verbs/optional-config.ts";
export { createPresetReadable } from "./verbs/readable.ts";
// The backward-bindings rule `PresetContext.resolvePresetUsage` runs; compose wires its three foreign inputs.
export { createResolvePresetUsage } from "./verbs/resolve-preset-usage.ts";
export { buildRolePresetParams } from "./verbs/role-preset-params.ts";
