// The roster collection's ROWS — the OWNER half of the config-rail seam (B10's library-management
// surface; the tag-collection anatomy). A row is a SCAN line: the name, then its SCENT on the subtitle
// beneath it (`rosterScent` — the census plus the member-name gloss; it rode the title line's trailing
// `markers` slot until #1838, which is where that count went to hide at CONTENT-pane width).
// Delete is the row's kebab (the house per-row destructive affordance — LibraryRow.actions →
// RowActionsMenu confirm, the #271 convergence home), and EDITING lives in the mounted member editor
// (`surfaces/roster-member-surface.tsx`). No windowed arm: a roster library is picked by name and bounded
// in practice (the 25-member cap bounds the rows' own height, not their count — but a saved-roster
// roster measured in hundreds is not a real library; revisit with the tag rows' virtual arm if it
// ever is).

import type { RosterPresetSummary } from "@orb/contracts/roster-preset";
import { Stack } from "@orb/ui/layout";
import type { ReactElement, RefCallback } from "react";
import { useRef } from "react";
import type { LibraryRowActions } from "#components";
import { LibraryRow, useRowDeleteFocus } from "#components";
import { useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import type { CollectionListView } from "#lib";
import { timeLib } from "#lib";
import { clearCollectionSelection } from "#state";
import { useRemoveRosterPreset } from "../hooks/use-roster-preset-mutations.ts";
import { rosterScent } from "../lib/roster-model.ts";
import { rosterStampLine } from "../lib/roster-stamp.ts";

function RosterLibraryRow({
  roster,
  selected,
  onSelect,
  onDelete,
  bodyRef,
}: {
  readonly bodyRef: RefCallback<HTMLElement>;
  readonly roster: RosterPresetSummary;
  readonly selected: boolean;
  readonly onSelect: () => void;
  /** MAY return a promise (#1563b, widened #1632): it flows through `LibraryRow.actions.onDelete` →
   *  `RowActionsMenu.destructive.onConfirm` → `ConfirmDialog.onConfirm`, which awaits it and becomes the
   *  retry surface. `() => void` accepted an async handler anyway, so the type contradicted the behaviour. */
  readonly onDelete: NonNullable<LibraryRowActions["onDelete"]>;
}): ReactElement {
  return (
    <LibraryRow
      bodyRef={bodyRef}
      actions={{
        name: roster.name,
        onDelete,
        deleteDescription: "This removes the saved roster only. Chats you started from it are untouched.",
      }}
      onSelect={onSelect}
      selected={selected}
      // THE CENSUS IS THE SUBTITLE, NOT A TITLE-LINE MARKER (#1838 — the tag rows' #1824 twin). It rode
      // `markers`, the title line's TRAILING slot, so at CONTENT-pane width the count docked at the row's
      // right edge several hundred px from the name it counts. the mock design §3.3 draws the roster subtitle as
      // "members · rules"; `rosterScent` is that string and its one home, and the member-name gloss that
      // used to be the whole subtitle survives as its tail. Both slots ride `aria-describedby`, so the
      // spoken row is one sentence now rather than two.
      subtitle={rosterScent(roster, rosterStampLine(roster, timeLib))}
      subtitleStep="label"
      title={roster.name}
    />
  );
}

export function RosterCollectionRows({ view }: { readonly view: CollectionListView }): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const { data: rosters } = useSuspenseQuery(trpc.rosterPreset.list.queryOptions());
  const remove = useRemoveRosterPreset({ trpc, invalidation });

  const filter = view.filter.trim().toLowerCase();
  const shown = filter === "" ? rosters : rosters.filter((roster) => roster.name.toLowerCase().includes(filter));
  // The rows take focus back on the Back from the roster one opened; the root, when that roster is gone.
  const listRootRef = useRef<HTMLDivElement>(null);
  const rowFocus = useRowDeleteFocus(
    listRootRef,
    shown.map((roster) => roster.id),
  );

  return (
    <Stack focusTarget={true} gap="tight" ref={listRootRef} tabIndex={-1}>
      {shown.map((roster) => (
        <RosterLibraryRow
          bodyRef={rowFocus.bodyRef(roster.id)}
          roster={roster}
          key={roster.id}
          onDelete={(): void => {
            remove.mutate({ presetId: roster.id });
            if (view.selectedId === roster.id) {
              clearCollectionSelection();
            }
          }}
          onSelect={(): void => view.onSelect(roster.id)}
          selected={view.selectedId === roster.id}
        />
      ))}
    </Stack>
  );
}
