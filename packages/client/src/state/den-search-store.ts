// The Den sessions search store: what the Den's list is filtering its sessions by. A store for the reason
// `refinery-search-store.ts` states: the list band's census and the rows share no React parent. Not persisted.

import { createGatedStore } from "./create-gated-store.ts";

interface DenSearchState {
  /** The search text (`""` = every session shows). */
  readonly query: string;
}

const useDenSearchStore = createGatedStore<DenSearchState>("den-search", (): DenSearchState => ({ query: "" }));

/** Write the search text (every keystroke, and the empty state's Clear). */
export function setDenSearchQuery(query: string): void {
  useDenSearchStore.setState({ query }, false, "den-search/query");
}

/** Reactive: the search text. */
export function useDenSearchQuery(): string {
  return useDenSearchStore((s) => s.query);
}
