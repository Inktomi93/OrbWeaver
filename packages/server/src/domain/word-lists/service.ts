// domain/word-lists — COMPOSITION ROOT: wires the verbs over the DI bundle (zero logic). The Word lists library (D358).
// This domain owns the DATA; the native phrase ban that runs on it is `@orb/kit/phrase-ban`, driven by inference.

import { databaseForOwner } from "@orb/db/wiring-owner";
import type { WordListsAssemblyContext, WordListsContext, WordListsService } from "./contract/service.ts";
import { createImportWords, createMoveWords, createPreviewImport, createRemoveWords } from "./verbs/bulk.ts";
import { createExportFiles, createExportList, createImportFile } from "./verbs/portability.ts";
import { createCount, createGet, createList, createReadByNames, createUsage } from "./verbs/read.ts";
import { createCreate, createRemove, createRename, createUpdate } from "./verbs/write.ts";

export function createWordListsService(input: WordListsAssemblyContext): WordListsService {
  const ctx: WordListsContext = { ...input, db: databaseForOwner(input.db) };
  return {
    list: createList(ctx),
    count: createCount(ctx),
    get: createGet(ctx),
    usage: createUsage(ctx),
    create: createCreate(ctx),
    update: createUpdate(ctx),
    rename: createRename(ctx),
    remove: createRemove(ctx),
    removeWords: createRemoveWords(ctx),
    moveWords: createMoveWords(ctx),
    importWords: createImportWords(ctx),
    previewImport: createPreviewImport(ctx),
    exportList: createExportList(ctx),
    exportFiles: createExportFiles(ctx),
    importFile: createImportFile(ctx),
    readByNames: createReadByNames(ctx),
  };
}
