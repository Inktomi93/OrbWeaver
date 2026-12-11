// The Word lists collection's host-facing hooks (the `CollectionContribution` seam): the census, the landing facts, the
// member title, the create verb and the import door. The census reads the list read itself: a summary row carries no
// phrases, so the whole library is one small read the rows share.

import type { WordListSummary } from "@orb/contracts/word-lists";
import { isBanEffect, WORD_EFFECT_DEFAULT, WORD_IMPORT_TEXT_MAX } from "@orb/contracts/word-lists";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { useQuery } from "@tanstack/react-query";
import { useCollectionCount, useCreateWordList, useInvalidation, useTRPC } from "#data";
import type { CollectionCount, CollectionInsight, CollectionMemberId } from "#lib";
import { notify, readTextWithin, WORD_LISTS_GROUP_ID } from "#lib";
import { requestWordImport, selectCollectionMember, useCollectionSelection } from "#state";

const wordListIdSchema = typeIdSchema(ID_PREFIX.wordList);

function phraseCount(n: number): string {
  return `${String(n)} phrase${n === 1 ? "" : "s"}`;
}

export function useWordListsCount(): CollectionCount {
  const trpc = useTRPC();
  const census = useQuery({ ...trpc.wordLists.list.queryOptions(), select: (rows: readonly WordListSummary[]): number => rows.length });
  return useCollectionCount(census, trpc.wordLists.list.queryFilter());
}

/** The landing's library facts: how many lists sit at the ban end, and how many phrases the library holds. */
export function useWordListsInsights(): readonly CollectionInsight[] | undefined {
  const trpc = useTRPC();
  const rows = useQuery(trpc.wordLists.list.queryOptions()).data;
  if (rows === undefined) {
    return rows;
  }
  const bans = rows.filter((row) => isBanEffect(row.effect));
  const firstBan = bans[0];
  return [
    {
      id: "bans",
      label: "Lists that ban",
      value: `${String(bans.length)} of ${String(rows.length)}`,
      ...(firstBan === undefined
        ? {}
        : { open: { label: `Open ${firstBan.name}`, memberId: firstBan.id, run: (): void => selectCollectionMember(WORD_LISTS_GROUP_ID, firstBan.id) } }),
    },
    { id: "phrases", label: "Phrases", value: phraseCount(rows.reduce((sum, row) => sum + row.entryCount, 0)) },
  ];
}

export function useWordListMemberTitle(memberId: CollectionMemberId | null): string | undefined {
  const trpc = useTRPC();
  // The title host swaps this hook with its siblings in one fiber, so it keeps their exact shape (and compiled cache size).
  const rows = useQuery(trpc.wordLists.list.queryOptions()).data;
  return rows?.find((row) => row.id === memberId)?.name;
}

/** Create a list at the default effect from the asked name, then open it. */
export function useCreateWordListMember(): (name?: string, onCreated?: () => void, onSettled?: () => void) => void {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const create = useCreateWordList({ trpc, invalidation });
  return (name, onCreated, onSettled): void => {
    if (name === undefined) {
      return;
    }
    create.mutate(
      { name, effect: WORD_EFFECT_DEFAULT, entries: [] },
      {
        onSuccess: (row): void => {
          onCreated?.();
          selectCollectionMember(WORD_LISTS_GROUP_ID, row.id);
        },
        onSettled: (): void => onSettled?.(),
      },
    );
  };
}

/** The band's import door: read the file, then hand it to the import dialog, into the list that is open when there is one. */
export function useImportWordListFile(): (file: File) => void {
  const selection = useCollectionSelection();
  const open = selection?.kind === WORD_LISTS_GROUP_ID ? wordListIdSchema.safeParse(selection.memberId) : undefined;
  const into = open?.success === true ? open.data : null;
  return (file: File): void => {
    readTextWithin(file, WORD_IMPORT_TEXT_MAX)
      .then((text) => requestWordImport({ fileName: file.name, text, into }))
      .catch((error: unknown) => {
        notify.error(error instanceof Error ? error.message : "Couldn't read that file.");
      });
  };
}
