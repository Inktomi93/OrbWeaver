// The one home for the Word lists library file (D358): one list per file, both directions over one canonical shape. Pure:
// no I/O, no db, no ids. The backup bundle's `word-lists/` directory and the single-list export door write it; the bundle
// and the library's own JSON import read it (the import's `json` format takes any object with an `entries` array, so an
// exported list imports through the one import path as well).
//
// Round-trip drift guard: buildWordList(parseWordList(buildWordList(x))) deep-equals buildWordList(x).
//
// Defined through `#primitives/serde/lib`: envelope, decode, version gate and row loop are the spine's.

import type { PortableParse } from "@orb/contracts/portability";
import { WORD_LIST_SCHEMA_KIND } from "@orb/contracts/portability";
import type { WordListSource } from "@orb/contracts/word-lists";
import { wordEffectSchema, wordListDescriptionSchema, wordListNameSchema, wordListSourceSchema, wordPhraseSchema } from "@orb/contracts/word-lists";
import { z } from "zod";
import { defineJsonRowsSerde } from "#primitives/serde/lib";

const WORD_LIST_SCHEMA_VERSION = 1;

/** One list as it travels: no id (minted on import), no owner, no timestamps. A shipped list's source travels with it,
 *  so a restored list still names its licence; a file without one, or with one of another shape, has none. The same
 *  holds for its description. */
export interface CanonicalWordList {
  readonly name: string;
  readonly description: string | null;
  readonly effect: number;
  readonly entries: readonly string[];
  readonly source: WordListSource | null;
}

const headerSchema = z
  .object({
    name: wordListNameSchema,
    description: wordListDescriptionSchema.optional().catch(undefined),
    effect: wordEffectSchema,
    source: wordListSourceSchema.optional().catch(undefined),
  })
  .strip();
type WordListHeader = z.infer<typeof headerSchema>;

const wordListSerde = defineJsonRowsSerde<CanonicalWordList, string, WordListHeader>({
  schemaKind: WORD_LIST_SCHEMA_KIND,
  schemaVersion: WORD_LIST_SCHEMA_VERSION,
  plural: "entries",
  rowSchema: wordPhraseSchema,
  // A phrase this build would refuse (blank, too long) is one dropped row, never a refused file.
  rowPolicy: "drop",
  headerSchema,
  toWire: (list) => ({
    header: {
      name: list.name,
      ...(list.description === null ? {} : { description: list.description }),
      effect: list.effect,
      ...(list.source === null ? {} : { source: list.source }),
    },
    rows: list.entries,
  }),
  fromWire: (entries, header) => ({
    name: header.name,
    description: header.description ?? null,
    effect: header.effect,
    entries,
    source: header.source ?? null,
  }),
});

/** A list as the orb-native word-list JSON bytes. Deterministic key order makes the round trip byte-identical. */
export function buildWordList(list: CanonicalWordList): Uint8Array {
  return wordListSerde.build(list);
}

/** Orb-native word-list JSON bytes as a list, or the typed reason they were refused. */
export function parseWordList(bytes: Uint8Array): PortableParse<CanonicalWordList> {
  return wordListSerde.parse(bytes);
}
