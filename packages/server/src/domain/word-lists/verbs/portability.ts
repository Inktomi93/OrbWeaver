// verbs: exportList, exportFiles and importFile — the library's portable file (`#primitives/serde/word-list`). The
// single-list door and the backup bundle write one projection, so a shared list and a restored one cannot differ.
//
// - An import never updates or deletes an owned list. A file equal to an owned list (same name, effect and phrases)
//   reuses it, under its own name or a free name an earlier restore gave it; a file whose name the owner already uses for other content lands beside it under a free name.
// - One bad file is a named outcome, never a throw, so it cannot abort the bundle.
// - `importFile` is the backup restore's door and keeps a list's `source`; the single-list import (`importWords`) reads
//   phrases only and sets none. Both keep a file's description: it is the owner's words, not a claim of provenance.

import type { PortableFile, PortableImportOutcome } from "@orb/contracts/portability";
import type { WordListView } from "@orb/contracts/word-lists";
import { WORD_LIST_ENTRIES_MAX } from "@orb/contracts/word-lists";
import type { UserId } from "@orb/kit/ids";
import { slugifyHandle } from "@orb/kit/slug";
import { nextFreeName, stripNameSuffix } from "@orb/kit/strings";
import { buildWordList, parseWordList } from "#primitives/serde/word-list";
import type { WordListsContext, WordListsService } from "../contract/service.ts";
import { WORD_LIST_AUDIT_ENTITY } from "../contract/service.ts";
import { insertRow, listOwnedRows, loadOwnedView, viewOf } from "../persistence/queries.ts";
import { storedDescription } from "../substrate/description.ts";
import { withPhrases } from "../substrate/entries.ts";

/** Why a portable word-list file did not land, beside the serde's own parse failures. */
const TOO_LARGE = "too-large";

function fileOf(list: WordListView): PortableFile {
  return { filename: `${slugifyHandle(list.name)}-${list.id}.json`, bytes: buildWordList(list) };
}

export function createExportList(ctx: WordListsContext): WordListsService["exportList"] {
  return async ({ principal, id }) => {
    const file = fileOf(await loadOwnedView(ctx.db, principal.userId, id));
    return { filename: file.filename, fileText: new TextDecoder().decode(file.bytes) };
  };
}

export function createExportFiles(ctx: WordListsContext): WordListsService["exportFiles"] {
  return async (ownerId) => (await listOwnedRows(ctx.db, ownerId)).map((row) => fileOf(viewOf(row)));
}

function sameList(a: WordListView, b: { readonly effect: number; readonly entries: readonly string[] }): boolean {
  return a.effect === b.effect && a.entries.length === b.entries.length && a.entries.every((phrase, index) => phrase === b.entries[index]);
}

export function createImportFile(ctx: WordListsContext): WordListsService["importFile"] {
  return async (ownerId: UserId, file: PortableFile): Promise<PortableImportOutcome> => {
    const parsed = parseWordList(file.bytes);
    if (!parsed.ok) {
      return { ok: false, error: parsed.reason };
    }
    const { name, description, effect, source } = parsed.value;
    if (parsed.value.entries.length > WORD_LIST_ENTRIES_MAX) {
      return { ok: false, error: TOO_LARGE };
    }
    const entries = withPhrases(name, [], parsed.value.entries).entries;
    const owned = (await listOwnedRows(ctx.db, ownerId)).map(viewOf);
    // A list an earlier restore landed under a free name (`Slop 2`) is the same list again.
    const held = owned.find((list) => (list.name === name || stripNameSuffix(list.name) === name) && sameList(list, { effect, entries }));
    if (held !== undefined) {
      return { ok: true, created: false, label: held.name };
    }
    const landed = nextFreeName(
      name,
      owned.map((list) => list.name),
    );
    const at = ctx.now();
    const id = ctx.newWordListId();
    // This door is the backup restore's alone: the owner's own bundle carries a shipped list's source back as it holds it.
    await insertRow(ctx.db, { id, ownerId, name: landed, description: storedDescription(description), effect, entries, source, createdAt: at, updatedAt: at });
    await ctx.audit(
      {
        actorUserId: ownerId,
        action: "wordList.import",
        entityType: WORD_LIST_AUDIT_ENTITY,
        entityId: id,
        metadata: { from: "file", entries: entries.length },
      },
      at,
    );
    ctx.emitUserEvent(ownerId, { type: "wordListsChanged" });
    return { ok: true, created: true, label: landed };
  };
}
