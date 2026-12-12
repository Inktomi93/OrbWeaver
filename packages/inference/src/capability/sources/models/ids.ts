// A vendor's closed model sets, read as the ids a row matches. Each vendor table in this folder keys every model it
// enumerates and states each fact a row's id set reads, so a new model is added once and decides every set there. A
// closed set lives in a table; a family that must catch an unlisted generation stays a pattern row, because a per-model
// row goes stale and cannot be discovered (`docs/plans/model-facts/design.md`, "Rejected"). `orb/closed-model-ids` refuses a
// closed set spelled in a curated or measured row file.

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
): string[] {
  return table.keys
    .filter((key) => keep(table.facts[key]))
    .flatMap((key) => namesOf(key, table.facts[key]).flatMap((name) => prefixes.map((prefix) => `${prefix}${name}`)));
}
