// domain/word-lists — COMPOSITION ROOT: wires the verbs over the DI bundle (zero logic). The Word lists library (D358).
// This domain owns the DATA; the native phrase ban that runs on it is `@orb/kit/phrase-ban`, driven by inference.

import { databaseForOwner } from "@orb/db/wiring-owner";
import type { WordListsAssemblyContext, WordListsContext, WordListsService } from "./contract/service.ts";
import { createImportWords, createMoveWords, createRemoveWords } from "./verbs/bulk.ts";
import { createGet, createList, createReadByNames } from "./verbs/read.ts";
import { createCreate, createRemove, createUpdate } from "./verbs/write.ts";

export function createWordListsService(input: WordListsAssemblyContext): WordListsService {
  const ctx: WordListsContext = { ...input, db: databaseForOwner(input.db) };
  return {
    list: createList(ctx),
    get: createGet(ctx),
    create: createCreate(ctx),
    update: createUpdate(ctx),
    remove: createRemove(ctx),
    removeWords: createRemoveWords(ctx),
    moveWords: createMoveWords(ctx),
    importWords: createImportWords(ctx),
    readByNames: createReadByNames(ctx),
  };
}
