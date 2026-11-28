// verb: import — the STANDALONE world-info-book import: parse an untrusted upload (orb-native envelope or a
// raw SillyTavern world file) through the ONE serde core, then the UNATTACHED additive owned write. Never
// throws for a malformed file: a parse miss returns `{ ok:false, error }`. The write is a batch of one. `export.ts` is the round-trip twin.

import { importNoteLine } from "@orb/contracts/import";
import { WORLD_INFO_SCHEMA_KIND } from "@orb/contracts/portability";
import { fileStem } from "@orb/kit/strings";
import { NEVER_ABORTED, soleResult } from "#primitives/abort";
import { portableParseError } from "#primitives/serde/lib";
import { parseWorldBookFile } from "#primitives/serde/world-info";
import type { ImportWorldBook, ImportWorldBookContext, ImportWorldBookOutcome } from "../contract/import.ts";

/** The name a SillyTavern world file lands under when the door learned no filename. */
const UNNAMED_BOOK = "Imported world book";

function bookNameFor(filename: string | undefined): string {
  const stem = filename === undefined ? "" : fileStem(filename);
  return stem.length > 0 ? stem : UNNAMED_BOOK;
}

export function createImportWorldBook(ctx: ImportWorldBookContext): ImportWorldBook {
  return async ({ ownerId, bytes, filename }): Promise<ImportWorldBookOutcome> => {
    const parsed = parseWorldBookFile(bytes, bookNameFor(filename));
    if (!parsed.ok) {
      return { ok: false, error: portableParseError(WORLD_INFO_SCHEMA_KIND, parsed.reason) };
    }
    const result = soleResult(await ctx.importStandalone({ ownerId, books: [parsed.value], dryRun: false, signal: NEVER_ABORTED }));
    // Each field the file spelled wrong that the parse left out, named the way a card import names its own.
    const notes = (parsed.notes ?? []).map(importNoteLine);
    return { ok: true, created: result.created, name: result.name, renamedFrom: result.renamedFrom, ...(notes.length > 0 ? { notes } : {}) };
  };
}
