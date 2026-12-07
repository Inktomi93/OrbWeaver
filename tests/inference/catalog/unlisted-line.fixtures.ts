// The warn line a model list writes about the models it left off, split into its entries. Each entry reads
// `id: reason (cite)`, the cite being the curated row's own words, so a case states the ids and reasons and checks that a
// cite rides beside each, instead of copying every row's cite into the test.
import { UNLISTED_ENTRY_JOINER, unlistedModelsHead } from "#inference/backends/wire/list-copy.ts";

/** The entries of the one logged line that names `count` models left off a list of `total` under `label`. */
export function unlistedEntriesOf(messages: readonly string[], label: string, total: number, count: number): string[] {
  const head = unlistedModelsHead(label, total, count);
  const line = messages.find((message) => message.startsWith(head));
  if (line === undefined) {
    throw new Error(`no line names ${String(count)} of ${String(total)} ${label} left off the list (${String(messages.length)} messages logged)`);
  }
  return line.slice(head.length).split(UNLISTED_ENTRY_JOINER);
}

/** Each entry's `id: reason`, with the parenthesised cite taken off, and the entries that carry no cite. */
export function unlistedReasonsOf(entries: readonly string[]): { readonly reasons: string[]; readonly uncited: string[] } {
  const cited = /^(?<reason>[^(]+?) \((?<cite>.+)\)$/su;
  const parsed = entries.map((entry) => ({ entry, groups: cited.exec(entry)?.groups }));
  return {
    reasons: parsed.map(({ entry, groups }) => groups?.["reason"] ?? entry),
    uncited: parsed.filter(({ groups }) => groups === undefined).map(({ entry }) => entry),
  };
}
