// domain/import — FRONT DOOR: the only legal external import; re-exports the public surface.

export type { ImportFile } from "./contract/cards.ts";
export type { UploadedFile } from "./contract/collection.ts";
export type { ImportDriverDeps } from "./contract/drivers.ts";
export type { ExportCurrentCard, ExportCurrentChats, OwnedChatTitle } from "./contract/identity.ts";
export type { ProfileDirImportDeps } from "./contract/profile-directory.ts";
export type {
  ImportReport,
  RestoreCharacterBookResult,
} from "./contract/results.ts";
export type {
  // R6 — the compose seam threads the orb-native chat bundle's three optional re-link ops through this shape.
  ImportProfileDeps,
} from "./contract/service.ts";
export type { ImportWorkloadDeps, SettleImportMemory } from "./contract/workloads.ts";
export { importStagedArchive, runBundleImport } from "./loader/import-bundle.ts";
export { importCardBatch } from "./loader/import-card-batch.ts";
export { runProfileDirectory } from "./loader/profile-directory.ts";
export { createImportWorkloadDrivers, createRefreshImportPlannerStats } from "./loader/workload-drivers.ts";
export { createImportService } from "./service.ts";
export { buildImportContext } from "./substrate/build-context.ts";
export { cardPngIdentity } from "./substrate/card.ts";
export { backupFormatVerdict } from "./substrate/index.ts";
export { decodePersonaCollisionChoices } from "./substrate/persona-collision.ts";
export { incomingPersonasOf } from "./substrate/persona-review.ts";
export { DEFAULT_IMPORT_STAGING_DIR, STAGED_BUNDLE_PREFIX, STAGED_TREE_PREFIX, stagedOwnerRoot } from "./substrate/staging.ts";
export { createEnqueueImportIndex } from "./verbs/enqueue-import-index.ts";
export { createImportLibraryEmitter } from "./verbs/import-library-emitter.ts";
export { createInstallerCharacterImport, serializeImportCard } from "./verbs/installer-character.ts";
export { createPortableImports } from "./verbs/portable-imports.ts";
export { createSettleImportMemory } from "./verbs/settle-import-memory.ts";
export { createSettleImportStats } from "./verbs/settle-import-stats.ts";
export { createImportWorkloadContributions } from "./workload-contributions.ts";
