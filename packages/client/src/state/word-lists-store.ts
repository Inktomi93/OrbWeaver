// The Word lists library's cross-pane state. The group band's import door and the list it opens into are drawn by two
// components that never meet (the host's band, this library's rows), and the context pane's "Show them" filters a
// phrase list the member surface draws, so both requests ride here.

import type { WordRoute } from "@orb/contracts/word-lists";
import type { WordListId } from "@orb/kit/ids";
import { createGatedStore } from "./create-gated-store.ts";

/** A file the band's import door read, waiting for the import dialog; `into` is the list that was open when it was picked. */
export interface WordImportRequest {
  readonly fileName: string;
  readonly text: string;
  readonly into: WordListId | null;
}

interface WordListsState {
  readonly importRequest: WordImportRequest | null;
  /** The route the open list's phrases are filtered to, for the list it names. */
  readonly routeFilter: { readonly listId: WordListId; readonly route: WordRoute } | null;
}

const useWordListsStore = createGatedStore<WordListsState>("word-lists", (): WordListsState => ({ importRequest: null, routeFilter: null }));

export function requestWordImport(request: WordImportRequest): void {
  useWordListsStore.setState({ importRequest: request }, false, "wordLists/requestImport");
}

export function clearWordImportRequest(): void {
  useWordListsStore.setState({ importRequest: null }, false, "wordLists/clearImport");
}

export function useWordImportRequest(): WordImportRequest | null {
  return useWordListsStore((s) => s.importRequest);
}

export function filterWordListToRoute(listId: WordListId, route: WordRoute): void {
  useWordListsStore.setState({ routeFilter: { listId, route } }, false, "wordLists/filterRoute");
}

export function clearWordListRouteFilter(): void {
  useWordListsStore.setState({ routeFilter: null }, false, "wordLists/clearRouteFilter");
}

/** The route `listId`'s phrases are filtered to, or `null`. */
export function useWordListRouteFilter(listId: WordListId): WordRoute | null {
  return useWordListsStore((s) => (s.routeFilter?.listId === listId ? s.routeFilter.route : null));
}
