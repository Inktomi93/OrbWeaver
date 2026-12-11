// verbs: list, count, get, usage and readByNames — the reads. Owner-scoped in every WHERE; a read writes no audit.

import { WordListNotFoundError } from "../contract/errors.ts";
import type { WordListsContext, WordListsService } from "../contract/service.ts";
import { countOwnedRows, listOwnedRows, loadOwnedRow, loadOwnedRowsByName, loadOwnedView, summaryOf, viewOf } from "../persistence/queries.ts";

export function createList(ctx: WordListsContext): WordListsService["list"] {
  return async ({ principal }) => (await listOwnedRows(ctx.db, principal.userId)).map(summaryOf);
}

export function createCount(ctx: WordListsContext): WordListsService["count"] {
  return async ({ principal }) => await countOwnedRows(ctx.db, principal.userId);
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

export function createUsage(ctx: WordListsContext): WordListsService["usage"] {
  return async ({ principal, id }) => {
    const list = await loadOwnedView(ctx.db, principal.userId, id);
    return { presets: [...(await ctx.presetsNamingList(principal.userId, list.name))] };
  };
}

export function createReadByNames(ctx: WordListsContext): WordListsService["readByNames"] {
  return async (ownerId, names) => (await loadOwnedRowsByName(ctx.db, ownerId, names)).map(viewOf);
}
