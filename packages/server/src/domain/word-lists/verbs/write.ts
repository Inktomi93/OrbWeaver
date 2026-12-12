// verbs: create, update, rename and remove — the library's own writes. Each runs the phrase rules (`substrate/entries.ts`),
// refuses a name the owner already uses with a typed conflict, stamps from the injected clock and writes an audit row.

import { WordListNameConflictError, WordListNotFoundError } from "../contract/errors.ts";
import type { WordListsContext, WordListsService } from "../contract/service.ts";
import { WORD_LIST_AUDIT_ENTITY } from "../contract/service.ts";
import { deleteRow, insertRow, loadOwnedRow, loadOwnedView, ownedNameTaken, renameRow, updateRow, viewOf } from "../persistence/queries.ts";
import { storedDescription } from "../substrate/description.ts";
import { withPhrases } from "../substrate/entries.ts";

export function createCreate(ctx: WordListsContext): WordListsService["create"] {
  return async ({ principal, name, description, effect, entries, source }) => {
    const ownerId = principal.userId;
    if (await ownedNameTaken(ctx.db, ownerId, name)) {
      throw new WordListNameConflictError(name);
    }
    const kept = withPhrases(name, [], entries).entries;
    const at = ctx.now();
    const id = ctx.newWordListId();
    await insertRow(ctx.db, {
      id,
      ownerId,
      name,
      description: storedDescription(description ?? null),
      effect,
      entries: kept,
      source: source ?? null,
      createdAt: at,
      updatedAt: at,
    });
    await ctx.audit(
      { actorUserId: ownerId, action: "wordList.create", entityType: WORD_LIST_AUDIT_ENTITY, entityId: id, metadata: { name, entries: kept.length } },
      at,
    );
    ctx.emitUserEvent(ownerId, { type: "wordListsChanged" });
    return await loadOwnedView(ctx.db, ownerId, id);
  };
}

export function createUpdate(ctx: WordListsContext): WordListsService["update"] {
  return async ({ principal, id, description, effect, add }) => {
    const ownerId = principal.userId;
    const row = await loadOwnedRow(ctx.db, ownerId, id);
    if (row === undefined) {
      throw new WordListNotFoundError(id);
    }
    const entries = add === undefined ? undefined : withPhrases(row.name, viewOf(row).entries, add).entries;
    const at = ctx.now();
    await updateRow(ctx.db, ownerId, id, { description: storedDescription(description), effect, entries, updatedAt: at });
    await ctx.audit(
      {
        actorUserId: ownerId,
        action: "wordList.update",
        entityType: WORD_LIST_AUDIT_ENTITY,
        entityId: id,
        metadata: { effect: effect ?? row.effect, added: add?.length ?? 0 },
      },
      at,
    );
    ctx.emitUserEvent(ownerId, { type: "wordListsChanged" });
    return await loadOwnedView(ctx.db, ownerId, id);
  };
}

export function createRename(ctx: WordListsContext): WordListsService["rename"] {
  return async ({ principal, id, name, renamePresets }) => {
    const ownerId = principal.userId;
    const row = await loadOwnedRow(ctx.db, ownerId, id);
    if (row === undefined) {
      throw new WordListNotFoundError(id);
    }
    if (name === row.name) {
      return viewOf(row);
    }
    if (await ownedNameTaken(ctx.db, ownerId, name, id)) {
      throw new WordListNameConflictError(name);
    }
    const at = ctx.now();
    const presetStatements = renamePresets ? await ctx.renameInPresets(ownerId, row.name, name, at) : [];
    await renameRow(ctx.db, ownerId, { id, patch: { name, updatedAt: at }, presetStatements });
    await ctx.audit(
      {
        actorUserId: ownerId,
        action: "wordList.rename",
        entityType: WORD_LIST_AUDIT_ENTITY,
        entityId: id,
        metadata: { from: row.name, to: name, presets: presetStatements.length },
      },
      at,
    );
    ctx.emitUserEvent(ownerId, { type: "wordListsChanged" });
    if (presetStatements.length > 0) {
      ctx.emitUserEvent(ownerId, { type: "presetsChanged" });
    }
    return await loadOwnedView(ctx.db, ownerId, id);
  };
}

export function createRemove(ctx: WordListsContext): WordListsService["remove"] {
  return async ({ principal, id }) => {
    const ownerId = principal.userId;
    const row = await loadOwnedRow(ctx.db, ownerId, id);
    if (row === undefined) {
      throw new WordListNotFoundError(id);
    }
    await deleteRow(ctx.db, ownerId, id);
    await ctx.audit(
      { actorUserId: ownerId, action: "wordList.remove", entityType: WORD_LIST_AUDIT_ENTITY, entityId: id, metadata: { name: row.name } },
      ctx.now(),
    );
    ctx.emitUserEvent(ownerId, { type: "wordListsChanged" });
  };
}
