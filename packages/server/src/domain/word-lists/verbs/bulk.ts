// verbs: removeWords, moveWords, importWords and previewImport — bulk edit and the one import path. A move writes both
// lists in one batch, so a phrase is never in both or in neither. An import into a new list refuses a taken name before
// it reads. A list file this app wrote, read as a list file (`json`), brings its description to a new list; read in any
// other format it is that format's phrases and describes nothing. An import into an existing list keeps that list's own.

import type { ImportWordsInput } from "@orb/contracts/word-lists";
import { wordPhraseKey } from "@orb/contracts/word-lists";
import type { UserId, WordListId } from "@orb/kit/ids";
import { parseWordList } from "#primitives/serde/word-list";
import { WordListMoveToSelfError, WordListNameConflictError, WordListNotFoundError } from "../contract/errors.ts";
import type { WordListsContext, WordListsService } from "../contract/service.ts";
import { WORD_LIST_AUDIT_ENTITY } from "../contract/service.ts";
import { insertRow, loadOwnedRow, loadOwnedView, ownedNameTaken, summaryOfView, updateRow, updateTwoRows, viewOf } from "../persistence/queries.ts";
import { storedDescription } from "../substrate/description.ts";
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
    ctx.emitUserEvent(ownerId, { type: "wordListsChanged" });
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
    ctx.emitUserEvent(ownerId, { type: "wordListsChanged" });
    return { from: await loadOwnedView(ctx.db, ownerId, from), to: await loadOwnedView(ctx.db, ownerId, to) };
  };
}

// One import, read and judged and not yet written: the preview reports it, the import writes it, so the two cannot
// disagree. A new list's name is refused when taken before anything is read.
interface ImportPlan {
  readonly target:
    | { readonly kind: "new"; readonly name: string; readonly description: string | null; readonly effect: number }
    | { readonly kind: "existing"; readonly id: WordListId };
  readonly read: ReturnType<typeof importedEntries>;
  /** Phrases the list holds after the import and did not before, and phrases it held before and does not after. */
  readonly added: number;
  readonly removed: number;
}

async function planImport(ctx: WordListsContext, ownerId: UserId, input: ImportWordsInput): Promise<ImportPlan> {
  const { into, format, text } = input;
  if (into.kind === "new") {
    if (await ownedNameTaken(ctx.db, ownerId, into.name)) {
      throw new WordListNameConflictError(into.name);
    }
    const fresh = importedEntries({ name: into.name, format, text, mode: "replace", existing: [] });
    return {
      target: { kind: "new", name: into.name, description: format === "json" ? describedBy(text) : null, effect: into.effect },
      read: fresh,
      added: fresh.added,
      removed: 0,
    };
  }
  const list = await loadOwnedView(ctx.db, ownerId, into.id);
  const read = importedEntries({ name: list.name, format, text, mode: into.mode, existing: list.entries });
  const before = new Set(list.entries.map(wordPhraseKey));
  const after = new Set(read.entries.map(wordPhraseKey));
  return {
    target: { kind: "existing", id: into.id },
    read,
    added: [...after].filter((key) => !before.has(key)).length,
    removed: [...before].filter((key) => !after.has(key)).length,
  };
}

// The description a list file this app wrote carries, read by the one serde; any other text describes nothing.
function describedBy(text: string): string | null {
  const parsed = parseWordList(new TextEncoder().encode(text));
  return parsed.ok ? storedDescription(parsed.value.description) : null;
}

export function createPreviewImport(ctx: WordListsContext): WordListsService["previewImport"] {
  return async ({ principal, input }) => {
    const { read, added, removed } = await planImport(ctx, principal.userId, input);
    return { added, removed, skipped: read.skipped };
  };
}

export function createImportWords(ctx: WordListsContext): WordListsService["importWords"] {
  return async ({ principal, input }) => {
    const ownerId = principal.userId;
    const { into, format } = input;
    const { target, read, added, removed } = await planImport(ctx, ownerId, input);
    const at = ctx.now();
    let id: WordListId;
    if (target.kind === "new") {
      id = ctx.newWordListId();
      // A shared file reads as phrases only and never names a source, so it cannot pass as a shipped, licensed list.
      await insertRow(ctx.db, {
        id,
        ownerId,
        name: target.name,
        description: target.description,
        effect: target.effect,
        entries: read.entries,
        source: null,
        createdAt: at,
        updatedAt: at,
      });
    } else {
      id = target.id;
      await updateRow(ctx.db, ownerId, id, { entries: read.entries, updatedAt: at });
    }
    await ctx.audit(
      {
        actorUserId: ownerId,
        action: "wordList.import",
        entityType: WORD_LIST_AUDIT_ENTITY,
        entityId: id,
        metadata: { format, added, removed, into: into.kind },
      },
      at,
    );
    ctx.emitUserEvent(ownerId, { type: "wordListsChanged" });
    return { list: summaryOfView(await loadOwnedView(ctx.db, ownerId, id)), added, removed, skipped: read.skipped };
  };
}
