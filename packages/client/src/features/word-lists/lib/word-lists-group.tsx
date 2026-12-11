// The Word lists config group (D358): the library's identity on the group base, its `CollectionContribution` riding the
// `collection` body arm.

import { Type } from "@orb/ui/icons";
import { useQuery } from "@tanstack/react-query";
import { useTRPC } from "#data";
import { WORD_LISTS_GROUP_DESCRIPTION, WORD_LISTS_GROUP_ID, WORD_LISTS_GROUP_LABEL } from "#lib";
import type { ConfigGroupDefinition, ConfigSearchRow } from "#state";
import { wordListsCollection } from "./word-lists-collection.tsx";

/** The lists as search rows, so the config search finds a list by name. */
function useWordListSearchRows(): readonly ConfigSearchRow[] {
  const trpc = useTRPC();
  const { data } = useQuery(trpc.wordLists.list.queryOptions());
  return (data ?? []).map((row) => ({ id: row.id, label: row.name, memberId: row.id }));
}

export const wordListsGroup: ConfigGroupDefinition = {
  id: WORD_LISTS_GROUP_ID,
  shelf: "collections",
  label: WORD_LISTS_GROUP_LABEL,
  icon: Type,
  order: 25,
  description: WORD_LISTS_GROUP_DESCRIPTION,
  useSearchRows: useWordListSearchRows,
  body: { kind: "collection", collection: wordListsCollection },
};
