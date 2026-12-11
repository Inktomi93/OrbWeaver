// What the Chat connection does with each phrase (`wordLists.status`), read for every entry in pages the read's cap allows,
// never per scroll window, so the counts are whole and a row's line never flickers as it scrolls.

import type { WordEntry, WordRoute, WordStatus, WordStatusReason, WordStatusResult } from "@orb/contracts/word-lists";
import { WORD_STATUS_PHRASES_MAX } from "@orb/contracts/word-lists";
import { useQueries } from "@tanstack/react-query";
import { surfaceDeferredFailure } from "#lib";
import { useTRPC } from "./trpc.ts";

export interface WordListStatus {
  /** The Chat connection's label and model, or `null` when the Chat role has no model. */
  readonly connection: WordStatusResult["connection"];
  readonly metered: boolean;
  readonly antislop: boolean;
  readonly byPhrase: ReadonlyMap<string, WordStatus>;
  /** How many phrases each route takes, over every page that has answered. */
  readonly counts: ReadonlyMap<WordRoute, number>;
  /** How many unused phrases each reason holds; an unused phrase with no reason is counted under none. */
  readonly unusedReasons: ReadonlyMap<WordStatusReason, number>;
  /** The route most phrases take: a row whose route differs from it says so. */
  readonly common: WordRoute | undefined;
}

type WordListStatusRead =
  | { readonly state: "pending" }
  | { readonly state: "failed"; readonly retry: () => void }
  | ({ readonly state: "ready" } & WordListStatus);

function pagesOf(entries: readonly WordEntry[]): readonly (readonly WordEntry[])[] {
  const pages: WordEntry[][] = [];
  for (let at = 0; at < entries.length; at += WORD_STATUS_PHRASES_MAX) {
    pages.push(entries.slice(at, at + WORD_STATUS_PHRASES_MAX));
  }
  // No entries still asks once, so a reader can name the connection.
  return pages.length === 0 ? [[]] : pages;
}

export function useWordStatus(entries: readonly WordEntry[]): WordListStatusRead {
  const trpc = useTRPC();
  const reads = useQueries({ queries: pagesOf(entries).map((page) => trpc.wordLists.status.queryOptions({ entries: [...page] })) });
  if (reads.some((read) => read.isError)) {
    return {
      state: "failed",
      retry: (): void => {
        for (const read of reads) {
          read.refetch().catch(surfaceDeferredFailure);
        }
      },
    };
  }
  const answered = reads.flatMap((read) => (read.data === undefined ? [] : [read.data]));
  const first = answered[0];
  if (first === undefined || answered.length < reads.length) {
    return { state: "pending" };
  }
  const byPhrase = new Map<string, WordStatus>();
  const counts = new Map<WordRoute, number>();
  const unusedReasons = new Map<WordStatusReason, number>();
  for (const status of answered.flatMap((read) => read.entries)) {
    byPhrase.set(status.phrase, status);
    counts.set(status.route, (counts.get(status.route) ?? 0) + 1);
    if (status.reason !== null) {
      unusedReasons.set(status.reason, (unusedReasons.get(status.reason) ?? 0) + 1);
    }
  }
  const common = [...counts.entries()].toSorted((left, right) => right[1] - left[1])[0]?.[0];
  return { state: "ready", connection: first.connection, metered: first.metered, antislop: first.antislop, byPhrase, counts, unusedReasons, common };
}

/** One list's phrases, each at the list's effect. */
export function listEntries(list: { readonly entries: readonly string[]; readonly effect: number }): readonly WordEntry[] {
  return list.entries.map((phrase) => ({ phrase, effect: list.effect }));
}
