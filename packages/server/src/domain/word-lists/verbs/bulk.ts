// verbs: removeWords, moveWords and importWords — bulk edit and the one import path. A move writes both lists in one
// batch, so a phrase is never in both or in neither. An import into a new list refuses a taken name before it reads.

import { WordListMoveToSelfError, WordListNameConflictError, WordListNotFoundError } from "../contract/errors.ts";
import type { WordListsContext, WordListsService } from "../contract/service.ts";
import { WORD_LIST_AUDIT_ENTITY } from "../contract/service.ts";
import { insertRow, loadOwnedRow, loadOwnedView, ownedNameTaken, summaryOfView, updateRow, updateTwoRows, viewOf } from "../persistence/queries.ts";
import { importedEntries, withoutPhrases, withPhrases } from "../substrate/entries.ts";

export function createRemoveWords(ctx: WordListsContext): WordListsService["removeWords"] {
  return async ({ principal, id, phrases }) => {
    const ownerId = principal.userId;
    const row = await loadOwnedRow(ctx.db, ownerId, id);
    if (row === undefined) {
      throw new WordListNotFoundError(id);
    }
    const before = viewOf(row).entries;
    const entries = withoutPhrases(before, phrases);
    const at = ctx.now();
    await updateRow(ctx.db, ownerId, id, { entries, updatedAt: at });
    await ctx.audit(
      {
        actorUserId: ownerId,
        action: "wordList.removeWords",
        entityType: WORD_LIST_AUDIT_ENTITY,
        entityId: id,
        metadata: { removed: before.length - entries.length },
      },
      at,
    );
    return await loadOwnedView(ctx.db, ownerId, id);
  };
}

export function createMoveWords(ctx: WordListsContext): WordListsService["moveWords"] {
  return async ({ principal, from, to, phrases }) => {
    if (from === to) {
      throw new WordListMoveToSelfError();
    }
    const ownerId = principal.userId;
    const [source, target] = await Promise.all([loadOwnedRow(ctx.db, ownerId, from), loadOwnedRow(ctx.db, ownerId, to)]);
    if (source === undefined) {
      throw new WordListNotFoundError(from);
    }
    if (target === undefined) {
      throw new WordListNotFoundError(to);
    }
    const sourceEntries = viewOf(source).entries;
    const kept = withoutPhrases(sourceEntries, phrases);
    // Only phrases the source holds move, in the source's own spelling.
    const moving = sourceEntries.filter((entry) => !kept.includes(entry));
    const gained = withPhrases(target.name, viewOf(target).entries, moving).entries;
    const at = ctx.now();
    await updateTwoRows(ctx.db, ownerId, { id: from, patch: { entries: kept, updatedAt: at } }, { id: to, patch: { entries: gained, updatedAt: at } });
    await ctx.audit(
      { actorUserId: ownerId, action: "wordList.moveWords", entityType: WORD_LIST_AUDIT_ENTITY, entityId: from, metadata: { to, moved: moving.length } },
      at,
    );
    return { from: await loadOwnedView(ctx.db, ownerId, from), to: await loadOwnedView(ctx.db, ownerId, to) };
  };
}

export function createImportWords(ctx: WordListsContext): WordListsService["importWords"] {
  return async ({ principal, input }) => {
    const ownerId = principal.userId;
    const { into, format, text } = input;
    if (into.kind === "new") {
      if (await ownedNameTaken(ctx.db, ownerId, into.name)) {
        throw new WordListNameConflictError(into.name);
      }
      const read = importedEntries({ name: into.name, format, text, mode: "replace", existing: [] });
      const at = ctx.now();
      const id = ctx.newWordListId();
      await insertRow(ctx.db, { id, ownerId, name: into.name, effect: into.effect, entries: read.entries, createdAt: at, updatedAt: at });
      await ctx.audit(
        {
          actorUserId: ownerId,
          action: "wordList.import",
          entityType: WORD_LIST_AUDIT_ENTITY,
          entityId: id,
          metadata: { format, added: read.added, into: into.kind },
        },
        at,
      );
      return { list: summaryOfView(await loadOwnedView(ctx.db, ownerId, id)), added: read.added, skipped: read.skipped };
    }
    const row = await loadOwnedRow(ctx.db, ownerId, into.id);
    if (row === undefined) {
      throw new WordListNotFoundError(into.id);
    }
    const read = importedEntries({ name: row.name, format, text, mode: into.mode, existing: viewOf(row).entries });
    const at = ctx.now();
    await updateRow(ctx.db, ownerId, into.id, { entries: read.entries, updatedAt: at });
    await ctx.audit(
      {
        actorUserId: ownerId,
        action: "wordList.import",
        entityType: WORD_LIST_AUDIT_ENTITY,
        entityId: into.id,
        metadata: { format, added: read.added, into: into.kind, mode: into.mode },
      },
      at,
    );
    return { list: summaryOfView(await loadOwnedView(ctx.db, ownerId, into.id)), added: read.added, skipped: read.skipped };
  };
}
