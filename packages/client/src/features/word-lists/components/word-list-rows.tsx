// The Word lists LIST: one row per list, its phrase count and its effect in the scale's words. A list's lifecycle verbs live
// on its row's kebab (Export, Delete); the delete confirm names the presets that will stop using the list. The import
// dialog mounts here because the band whose door fills it is drawn beside these rows.

import type { WordListSummary } from "@orb/contracts/word-lists";
import type { WordListId } from "@orb/kit/ids";
import { Download, Icon } from "@orb/ui/icons";
import { Stack } from "@orb/ui/layout";
import { MenuItem } from "@orb/ui/menu";
import type { VirtualListHandle } from "@orb/ui/virtual-list";
import { VirtualList } from "@orb/ui/virtual-list";
import type { ReactElement } from "react";
import { useRef } from "react";
import type { RowDeleteFocus } from "#components";
import { LibraryRow, MutedLine, useRowDeleteFocus, WordEffectBadge } from "#components";
import { useInvalidation, useRemoveWordList, useSuspenseQuery, useTRPC, useTRPCClient } from "#data";
import type { CollectionListView } from "#lib";
import { downloadTextFile, ESTIMATED_ROW_PX, notify, ROW_EXPORT_NAME, WORD_LIST_DELETE_DESCRIPTION, WORD_LISTS_GROUP_LABEL } from "#lib";
import { clearCollectionSelection } from "#state";
import { WordImportDialog } from "./word-import-dialog.tsx";
import { WordListUsageLine } from "./word-list-usage.tsx";

// The kebab is the row's one cluster slot.
const WORD_LIST_CLUSTER_SLOTS = 1;

function phraseCount(n: number): string {
  return `${String(n)} phrase${n === 1 ? "" : "s"}`;
}

export function WordListRows({ view }: { readonly view: CollectionListView }): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const client = useTRPCClient();
  const { data: lists } = useSuspenseQuery(trpc.wordLists.list.queryOptions());
  const remove = useRemoveWordList({ trpc, invalidation });

  const needle = view.filter.trim().toLowerCase();
  const filtered = needle === "" ? lists : lists.filter((list) => list.name.toLowerCase().includes(needle));
  const listRootRef = useRef<HTMLDivElement>(null);
  const windowRef = useRef<VirtualListHandle>(null);
  const rowFocus = useRowDeleteFocus(
    listRootRef,
    filtered.map((list) => list.id),
    windowRef,
  );

  const onDelete = (id: WordListId): void => {
    if (view.selectedId === id) {
      clearCollectionSelection();
    }
    remove.mutate({ id });
  };

  const onExport = (id: WordListId): void => {
    client.wordLists.exportList
      .query({ id })
      .then((file) => downloadTextFile(file.filename, file.fileText))
      .catch((error: unknown) => {
        notify.error(error instanceof Error ? error.message : "Couldn't export the list.");
      });
  };

  const rows = ((): ReactElement | null => {
    if (filtered.length === 0) {
      return needle === "" ? null : <MutedLine announce={true}>No word lists match that filter.</MutedLine>;
    }
    return (
      <VirtualList
        aria-label={WORD_LISTS_GROUP_LABEL}
        estimateSize={(): number => ESTIMATED_ROW_PX.subtitled}
        fadeEdge={true}
        gapToken="field"
        getItemKey={(list): string => list.id}
        grow={true}
        items={filtered}
        ref={windowRef}
        renderItem={(list): ReactElement => (
          <WordListRow
            key={list.id}
            list={list}
            onDelete={onDelete}
            onExport={onExport}
            onSelect={(): void => view.onSelect(list.id)}
            rowFocus={rowFocus}
            selected={view.selectedId === list.id}
          />
        )}
      />
    );
  })();

  return (
    <>
      <Stack focusTarget={true} grow={true} ref={listRootRef} tabIndex={-1}>
        {rows}
      </Stack>
      <WordImportDialog lists={lists} />
    </>
  );
}

interface WordListRowProps {
  readonly list: WordListSummary;
  readonly selected: boolean;
  readonly onSelect: () => void;
  readonly onDelete: (id: WordListId) => void;
  readonly onExport: (id: WordListId) => void;
  readonly rowFocus: RowDeleteFocus;
}

function WordListRow({ list, selected, onSelect, onDelete, onExport, rowFocus }: WordListRowProps): ReactElement {
  return (
    <LibraryRow
      actions={{
        name: list.name,
        ...rowFocus.delete(list.id, (): void => onDelete(list.id)),
        deleteDescription: WORD_LIST_DELETE_DESCRIPTION,
        deleteBody: <WordListUsageLine listId={list.id} />,
        menuItemsAfter: (
          <MenuItem onClick={(): void => onExport(list.id)}>
            <Icon icon={Download} size="sm" />
            {ROW_EXPORT_NAME}
          </MenuItem>
        ),
      }}
      actionsReserved={WORD_LIST_CLUSTER_SLOTS}
      bodyRef={rowFocus.bodyRef(list.id)}
      markers={<WordEffectBadge effect={list.effect} />}
      onSelect={onSelect}
      selected={selected}
      subtitle={phraseCount(list.entryCount)}
      title={list.name}
    />
  );
}
