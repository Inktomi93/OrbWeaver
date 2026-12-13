// A vendor's closed model sets, read as the ids a row matches. Each vendor table in this folder keys every model it
// enumerates and states each fact a row's id set reads, so a new model is added once and decides every set there. A
// closed set lives in a table; a family that must catch an unlisted generation stays a pattern row, because a per-model
// row goes stale and cannot be discovered (`docs/law/inference-model-facts-detail.md`, "Settled questions").
//
// A shipped row's `ids` takes only a `ModelTableId`, which this module alone mints, so an id list a row file writes,
// imports or builds itself is a type error (`tests/inference/capability/sources/rows.test-d.ts`). Policy
// `mint-importers-model-table-ids` admits only the row index to the mint, and `orb/closed-model-ids` refuses a
// closed set spelled as a row's `model` pattern.

import { z } from "zod";

const modelTableIdSchema = z.string().min(1).brand<"ModelTableId">();

/** An id read from a model table: the only id a shipped row's `match.ids` takes. */
export type ModelTableId = z.output<typeof modelTableIdSchema>;

/** A vendor's model table: its keys in order, and each key's facts. */
export interface ModelTable<Key extends string, Facts> {
  readonly keys: readonly Key[];
  readonly facts: Readonly<Record<Key, Facts>>;
}

/** The id prefixes a row reads: none for the vendor's own route, a router's vendor namespace such as `openai/`. */
export type IdPrefixes = readonly string[];

/** The ids of the keys whose facts `keep` accepts, in key order: each name `namesOf` gives, under each prefix. */
export function idsWhere<Key extends string, Facts>(
  table: ModelTable<Key, Facts>,
  keep: (facts: Facts) => boolean,
  prefixes: IdPrefixes,
  namesOf: (key: Key, facts: Facts) => readonly string[] = (key) => [key],
): ModelTableId[] {
  return table.keys
    .filter((key) => keep(table.facts[key]))
    .flatMap((key) => namesOf(key, table.facts[key]).flatMap((name) => prefixes.map((prefix) => modelTableIdSchema.parse(`${prefix}${name}`))));
}

/** The ids of `keys`, in the table's key order, under each prefix: the rows that state one model's own value, such as its
 *  price. */
export function idsOfKeys<Key extends string>(tableKeys: readonly Key[], keys: readonly Key[], prefixes: IdPrefixes): ModelTableId[] {
  return tableKeys.filter((key) => keys.includes(key)).flatMap((key) => prefixes.map((prefix) => modelTableIdSchema.parse(`${prefix}${key}`)));
}
