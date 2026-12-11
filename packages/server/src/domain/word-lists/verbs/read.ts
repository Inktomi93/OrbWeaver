// verbs: list, get and readByNames — the reads. Owner-scoped in every WHERE; a read writes no audit.

import { WordListNotFoundError } from "../contract/errors.ts";
import type { WordListsContext, WordListsService } from "../contract/service.ts";
import { listOwnedRows, loadOwnedRow, loadOwnedRowsByName, summaryOf, viewOf } from "../persistence/queries.ts";

export function createList(ctx: WordListsContext): WordListsService["list"] {
  return async ({ principal }) => (await listOwnedRows(ctx.db, principal.userId)).map(summaryOf);
}

export function createGet(ctx: WordListsContext): WordListsService["get"] {
  return async ({ principal, id }) => {
    const row = await loadOwnedRow(ctx.db, principal.userId, id);
    if (row === undefined) {
      throw new WordListNotFoundError(id);
    }
    return viewOf(row);
  };
}

export function createReadByNames(ctx: WordListsContext): WordListsService["readByNames"] {
  return async (ownerId, names) => (await loadOwnedRowsByName(ctx.db, ownerId, names)).map(viewOf);
}
