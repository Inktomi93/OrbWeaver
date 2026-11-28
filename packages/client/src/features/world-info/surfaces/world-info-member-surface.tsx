// The world-info MEMBER EDITOR — CONTENT for one selected book. The SAME
// two-level editor the rail section's CONTENT mounted, unchanged: the book view (header + entry list + New
// entry) and, when an entry is selected, the full-fidelity entry editor drilled in the same region. Only its
// HOST moved — it is a collection's `detail` now, not a section's `content`.
//
// THE MEMBER ID IS RE-BRANDED HERE (the seam hands the host-opaque string): the book is looked up in the
// SAME `listBooksWithUsage` cache the rows render from, which both mints the branded `WorldBookId` and gives
// the GONE arm for free — another device deleting the open book leaves a sentence, not a 404 boundary.

import type { WorldBookId, WorldEntryId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { Badge } from "@orb/ui/badge";
import { Button } from "@orb/ui/button";
import { EmptyState } from "@orb/ui/empty-state";
import { BookOpen, Icon, Pencil, Plus } from "@orb/ui/icons";
import { Stack } from "@orb/ui/layout";
import { ListRow } from "@orb/ui/list-row";
import type { SortableItemKey } from "@orb/ui/sortable";
import { SortableList } from "@orb/ui/sortable";
import { Text } from "@orb/ui/text";
import { useToastManager } from "@orb/ui/toast";
import type { ReactElement, RefCallback } from "react";
import { useRef, useState } from "react";
import { DetailHeader, EditorPage, returnFocusToRow, useReturnToRowOnClose, useRowDeleteFocus } from "#components";
import { useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import type { CollectionMemberView, DrillBack } from "#lib";
import { createdStamp, editedStamp, sectionBackName, timeLib, useFocusOnMount, wasEditedAfterCreate } from "#lib";
import { clearWorldEntrySelection, selectWorldEntry, useSelectedWorldEntryId } from "#state";
import { BookDetailsDialog } from "../components/book-details-dialog.tsx";
import { EntryEditor } from "../components/entry-editor.tsx";
import { useApplyEntryOrder, useBackfillWorldTitles, useCreateWorldEntry, useUpdateWorldBook } from "../hooks/use-world-info-mutations.ts";
import type { WorldEntry } from "../lib/entry-editor-model.ts";
import { WORLD_INFO_EDIT_DETAILS_NAME, WORLD_INFO_NEW_ENTRY_NAME, WORLD_INFO_NO_ENTRIES_TITLE, worldInfoNewEntryInName } from "../lib/world-info-names.ts";

export function WorldInfoMemberSurface({ view }: { readonly view: CollectionMemberView }): ReactElement {
  const trpc = useTRPC();
  const { data: books } = useSuspenseQuery(trpc.worldInfo.listBooksWithUsage.queryOptions());
  const book = books.find((row) => row.id === view.memberId);
  const { back } = view;
  if (book === undefined) {
    // The EXIT rides the gone arm too (#1747) — the drill row is this surface's, so dropping it here would
    // strand a drilled reader on a book another device deleted.
    // action={null}: the world-info member editor's GONE arm — the open book was deleted on another device (the world-info verbs are bus-driven, so the roster refetches under the editor). The next step is picking another row in the sibling roster, which is on screen. Ends if this surface can be reached without its sibling roster.
    return (
      <Stack gap="block">
        <DetailHeader back={back} />
        <EmptyState
          action={null}
          description="This book was deleted. Pick another from the list."
          icon={<Icon icon={BookOpen} size="lg" />}
          title="Book not found"
        />
      </Stack>
    );
  }
  return <BookEditor back={back} bookId={book.id} />;
}

function BookEditor({ bookId, back }: { readonly bookId: WorldBookId; readonly back: DrillBack }): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const toast = useToastManager();
  const surfaceRef = useRef<HTMLDivElement>(null);
  useFocusOnMount(surfaceRef);
  const { data: book } = useSuspenseQuery(trpc.worldInfo.getBook.queryOptions({ bookId }));
  const { data: entries } = useSuspenseQuery(trpc.worldInfo.listEntries.queryOptions({ bookId }));
  const selectedEntryId = useSelectedWorldEntryId();
  const create = useCreateWorldEntry({ trpc, invalidation });
  const update = useUpdateWorldBook({ trpc, invalidation });
  const backfill = useBackfillWorldTitles({ trpc, invalidation });
  const reorder = useApplyEntryOrder({ trpc, invalidation });
  const [detailsOpen, setDetailsOpen] = useState(false);
  // The entry list unmounts under an open entry and mounts again when the entry closes, which hands focus back to its row.
  const entryListRef = useRef<HTMLDivElement>(null);
  const entryFocus = useRowDeleteFocus(
    entryListRef,
    entries.map((entry) => entry.id),
  );

  // A remembered entry from a DIFFERENT book simply doesn't match here, so the surface falls back to the
  // entry list — which is why the entry selection needs no clearing when the open book changes.
  const selectedEntry = entries.find((e) => e.id === selectedEntryId) ?? null;
  // The verb fills a blank title from the entry's keys, so an entry with no keys is one it leaves blank.
  const canBackfill = entries.some((e) => e.title.trim() === "" && (e.keys ?? []).length > 0);

  // Drag settled: the sortable reports the new key order; persist it (position i → priority N-i). The hook
  // optimistically re-sorts the cached list so the rows land instantly, then reconciles from the server.
  const onReorder = (orderedKeys: SortableItemKey[]): void => {
    reorder.mutate({ bookId, orderedEntryIds: orderedKeys.map((k) => typeIdSchema(ID_PREFIX.worldEntry).parse(k)) });
  };

  const onCreate = (): void => {
    create.mutate({ bookId, input: { title: WORLD_INFO_NEW_ENTRY_NAME, content: "" } }, { onSuccess: (created): void => selectWorldEntry(created.id) });
  };

  const onBackfill = (): void => {
    backfill.mutate(
      { bookId },
      {
        onSuccess: ({ filled }): void => {
          toast.add({
            title: filled === 0 ? "No blank titles to fill" : `Filled ${filled} title${filled === 1 ? "" : "s"}`,
          });
        },
      },
    );
  };

  if (selectedEntry !== null) {
    return <EntryMember bookName={book.name} entry={selectedEntry} />;
  }

  return (
    <EditorPage focusTarget={true} data-slot="world-info-member-editor" gap="block" ref={surfaceRef} tabIndex={-1}>
      {/* THE DRILL ROW (#1747, the mock design §3.4, board 06): `← Back to <library>` · the book's name · this
            book's OWN verbs — Edit details · Backfill · New entry, exactly the trio the board draws, moved
            up out of the two rows that used to carry them (the name+pencil row and the census row). No
            lifecycle chrome: Delete is the LIST row's kebab (D212, #271).
            EDIT DETAILS IS A LABELLED BUTTON NOW, not a bare pencil: the board names it, and the icon-only
            trigger's whole accessible name lived in an `aria-label` nothing on screen said. */}
      <DetailHeader
        actions={
          <>
            <Button variant="outline" onClick={(): void => setDetailsOpen(true)} size="sm">
              <Icon icon={Pencil} size="sm" />
              {WORLD_INFO_EDIT_DETAILS_NAME}
            </Button>
            {/* `secondary`, NOT `ghost` (side-eye 2026-08-19 P2, the zero-resting-affordance class): at
                  ghost this is a transparent, borderless accent word sitting 8px from a filled primary, so
                  the pair read as "one button and a caption" rather than as two verbs of different weight.
                  Secondary is the house's non-primary CHROME — it has a box at rest, and the primary keeps
                  its rank because it is the only filled control in the row. */}
            {canBackfill ? (
              <Button disabled={backfill.isPending} variant="outline" onClick={onBackfill} size="sm">
                Backfill titles
              </Button>
            ) : null}
            <Button disabled={create.isPending} onClick={onCreate} size="sm">
              <Icon icon={Plus} size="sm" />
              {WORLD_INFO_NEW_ENTRY_NAME}
            </Button>
          </>
        }
        back={back}
        title={book.name}
      />
      {book.description === null || book.description === "" ? null : <Text voice="gloss">{book.description}</Text>}

      {/* The entries census, alone on its row now that the three verbs moved up to the drill row (board
            06 draws it at the list's leading edge). */}
      <Text as="span" voice="datum">
        {entries.length === 1 ? "1 entry" : `${entries.length} entries`}
      </Text>

      {/* The root is where focus lands when an open entry is gone, so it stands with no entries left as well. */}
      <Stack focusTarget={true} ref={entryListRef} tabIndex={-1}>
        {entries.length === 0 ? (
          <EmptyState
            action={
              <Button aria-label={worldInfoNewEntryInName(book.name)} disabled={create.isPending} variant="outline" onClick={onCreate} size="sm">
                {WORLD_INFO_NEW_ENTRY_NAME}
              </Button>
            }
            description="Add an entry: a piece of lore that fires into the prompt when its keywords come up."
            icon={<Icon icon={BookOpen} size="lg" />}
            title={WORLD_INFO_NO_ENTRIES_TITLE}
          />
        ) : (
          // handle mode: only the grip drags, so each row's own click (drill into the editor) stays live.
          <SortableList
            getItemKey={(entry): SortableItemKey => entry.id}
            handle={true}
            itemLabel={(entry): string => entry.title}
            items={entries}
            onReorder={onReorder}
            renderItem={(entry): ReactElement => (
              <EntryRow bodyRef={entryFocus.bodyRef(entry.id)} entry={entry} onSelect={(id): void => selectWorldEntry(id)} />
            )}
          />
        )}
      </Stack>

      <BookDetailsDialog
        currentDescription={book.description}
        currentName={book.name}
        onOpenChange={setDetailsOpen}
        onSave={(patch): void => update.mutate({ bookId, input: patch })}
        open={detailsOpen}
      />
    </EditorPage>
  );
}

/** The open entry: its own page, so it takes arrival focus as every member does when it opens, leaves as one piece when Back
 *  pops it or when it is deleted elsewhere, and either way hands focus back to the entry list. */
function EntryMember({ bookName, entry }: { readonly bookName: string; readonly entry: WorldEntry }): ReactElement {
  const pageRef = useRef<HTMLDivElement>(null);
  useFocusOnMount(pageRef);
  useReturnToRowOnClose(pageRef, entry.id);
  return (
    <EditorPage focusTarget={true} data-slot="world-info-member-editor" gap="block" ref={pageRef} tabIndex={-1}>
      {/* THE ENTRY RUNG'S OWN DRILL ROW (#1747) — the same composite the book level above draws, so the
            two rungs of this one surface cannot speak two grammars. Its Back pops the ENTRY, never the
            book (the `makeSelectionSeam` stack's deepest rung), and it states the entry's name, which
            nothing else on this rung did: `EntryEditor` carries a Title FIELD, not a heading. */}
      <DetailHeader
        back={{
          label: sectionBackName(bookName),
          onClick: (): void => {
            returnFocusToRow(entry.id);
            clearWorldEntrySelection();
          },
        }}
        title={entry.title}
      >
        <Text voice="gloss">{entryStampLine(entry)}</Text>
      </DetailHeader>
      <EntryEditor entry={entry} onDeleted={(): void => clearWorldEntrySelection()} />
    </EditorPage>
  );
}

/** When the entry was made, and when it was last edited if that says something the first stamp does not. */
function entryStampLine(entry: WorldEntry): string {
  const created = createdStamp(timeLib, entry.createdAt);
  return wasEditedAfterCreate(entry.createdAt, entry.updatedAt) ? `${created} · ${editedStamp(timeLib, entry.updatedAt)}` : created;
}

/** One entry row in the book overview — title · a keyword/always summary · an enabled/disabled badge. */
function EntryRow({
  entry,
  onSelect,
  bodyRef,
}: {
  readonly entry: WorldEntry;
  readonly onSelect: (id: WorldEntryId) => void;
  readonly bodyRef: RefCallback<HTMLElement>;
}): ReactElement {
  const keys = entry.keys ?? [];
  const summary = keys.length === 0 ? "Always" : keys.join(", ");
  return (
    <ListRow
      actions={
        entry.enabled ? (
          <Badge tone="success" variant="solid" size="sm">
            On
          </Badge>
        ) : (
          <Badge size="sm">Off</Badge>
        )
      }
      bodyRef={bodyRef}
      clickable={true}
      onClick={(): void => onSelect(entry.id)}
      meta={timeLib.formatRelativeCompact(entry.updatedAt)}
      subtitle={summary}
      title={entry.title}
    />
  );
}
