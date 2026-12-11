// AN ACTIVE COLLECTION'S CONTENT — the LIBRARY: its glance, its control row, its facts and its MEMBER ROWS.
//
// ═══ THE OWNER MOVED THE MEMBERS HERE (ruling 2026-09-05) ══════════════════════════════════════
// "tag list under in list is kinda a no go that needs to move into content when clicking onto tags, same
// thing for regex and world info … right now its mixed and looks weird" · "so that means content will need
// to be redesigned for those interfaces to properly be consistent" · "redesign approved it can be built to
// spec but must match the mockups". This file builds
// the control row and the rows. The LIST keeps the band and nothing else
// (`config-list-collection-group.tsx`).
//
// This pane used to answer only "the collection is active and no member is open" with a glance, its facts
// and a sentence pointing AT THE LIST. It is the library now, so the sentence is gone (see the copy note
// below) and four things arrived from the LIST: the host's filter box, the create verb, the import door and
// the bulk toggle — every one of them a control the reader can only be looking at while looking at the
// library it belongs to.
//
// ITS HOOKS ARE UNCONDITIONAL FOR ONE CONTRIBUTION'S FIBER, WHICH IS WHY THE MOUNT IS KEYED (P0 — the
// clause survives this rewrite unchanged and matters MORE now, because this component calls more optional
// hooks than it used to). `useCount?.()`, `insights?.useInsights()` and the declared-or-not `bulkSelect` /
// `importFile` runners are optional-hook calls: their COUNT is fixed per contribution and varies BETWEEN
// contributions, so the invariant holds only while each library gets its own instance. A component is not a
// fiber — the `key={collection.id}` at the mount site (`config-content-surface.tsx`) is what makes that true.
// Any future host of this seam inherits the law; it is a property of the CONTRACT, not of this component.
//
// ═══ THE RULINGS THAT SURVIVE WITH A CHANGED INPUT ════════════════════════════════════════════════════
//  · F5 arm A — a zero-member library shows its own `emptyText` + one create door, in CONTENT. It was
//    already here and it is untouched (board 07).
//  · settling/failed split — a failed census states its error with a retry; a settling one draws no
//    verdict. INTACT. What changed is the CREATE verb inside the settling arm: it used to be withheld
//    ("the arm is not yet known"), and that was safe only because "the band's own `+` is on screen
//    throughout, so nothing is unreachable during that beat". The band's `+` moved here, so withholding it
//    would now make create genuinely unreachable for the beat — the capability lie the F5 ruling bans. The
//    control row therefore draws at every arm except the failure one, which has nothing to control.
//  · "the landing states what the LIST structurally cannot" — the facts stay, and they are still
//    drawn ONCE. They said what the LIST could not; they now say what the ROWS do not, which is the same
//    sentence about a different neighbour.
//  · The 30-member filter gate and `COLLECTION_WINDOW_MAX_HEIGHT` are DELETED WITH THEIR PREMISE, not
//    retuned (the mock design §3.2/§5.4 · stickler). Both existed because three collapsible bands shared one LIST
//    scroll column: the box had to be capped so a first library could not push its siblings below the fold,
//    and the filter was worth its 32px only past a glance. This pane is the library's alone and its scroller
//    is the pane, so the cap has nothing to protect and the filter is always worth drawing. The CAP became a
//    RE-BIND rather than a bare deletion: the landing is `min-h-0 flex-1` inside the pane and each library's
//    growing `VirtualList` takes the landing's free space, so the window is the pane's height at every width
//    instead of 384px at all of them, and never less than the primitive's own floor.
//
// THE HOST SENTENCE IS GONE, AND THAT IS A STATED DEVIATION. `CONFIG_COLLECTION_LANDING.hint` read "Pick one
// from the list to open its editor." The stickler's §5.3 says such copy must be REPLACED rather than
// deleted; the approved board 02 draws no sentence in this position, and "must match the mockups" is the
// newer and higher word. The sentence's JOB was to say where the members are, and the members are now the
// next thing on the pane — a line restating that would be the affordance-shaped text removed from
// this very surface. Deleted with its one reader; the fork is recorded in the build report.

import { Button } from "@orb/ui/button";
import { EmptyState } from "@orb/ui/empty-state";
import { FileTrigger } from "@orb/ui/file-trigger";
import { EllipsisVertical, Icon, ListChecks, Plus, Upload } from "@orb/ui/icons";
import { Input } from "@orb/ui/input";
import { Container, Row, Stack } from "@orb/ui/layout";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@orb/ui/menu";
import { Skeleton } from "@orb/ui/skeleton";
import { Text } from "@orb/ui/text";
import type { ReactElement, ReactNode } from "react";
import { useRef, useState } from "react";
import { CountText, QueryBoundary } from "#components";
import { QueryErrorState } from "#data";
import type { CollectionContribution, CollectionInsight, CollectionMemberId } from "#lib";
import { CLEAR_FILTER_NAME, DIALOG_VERBS, useFocusOnSwap } from "#lib";
import type { CollectionGroupDefinition } from "#state";
import { selectCollectionMemberFromList, useCollectionSelection } from "#state";
import { CONFIG_MORE_LIBRARY_ACTIONS_NAME, collectionEmptyTitle, collectionFilterName } from "../lib/config-control-names.ts";
import { ConfigPaneGlance } from "./config-pane-glance.tsx";

export function ConfigCollectionLanding({ group }: { readonly group: CollectionGroupDefinition }): ReactNode {
  // THE IMPORT DIALOG MOUNTS ONCE, BESIDE THE ARMS AND NEVER INSIDE ONE. An import into an empty library writes
  // its first member, the census flips from 0 to 1 and the arm swaps; a dialog mounted inside an arm would
  // remount mid-import and lose its finished result.
  return (
    <>
      <CollectionLandingArm group={group} />
      {group.body.collection.importFile?.dialog?.()}
    </>
  );
}

function CollectionLandingArm({ group }: { readonly group: CollectionGroupDefinition }): ReactNode {
  const collection = group.body.collection;
  const census = collection.useCount?.();
  const count = census?.count;
  const insights = collection.insights?.useInsights();
  const selection = useCollectionSelection();
  // The filter is HOST chrome — one grammar and one box for every library — and applying it is the owner's,
  // because the owner is the only party that knows what its rows are made of (`CollectionListView.filter`).
  // It lives here rather than in the LIST band's frame for the same reason the rows do.
  const [filter, setFilter] = useState("");
  // A census that FAILED and produced no number. A failed REFETCH over a warm cache still has a number, and
  // that arm keeps stating it — the pane says "couldn't load" only when it genuinely has nothing to say.
  if (census?.failed === true && count === undefined) {
    return (
      <Stack data-collection={group.id} data-slot="config-collection-landing" gap="section">
        {/* The library still NAMES itself while its census is broken: the reader navigated here on purpose,
            and a pane that answers a click with an error alone loses the one fact it never had to read. */}
        <ConfigPaneGlance blurb={true} group={group} level={2} />
        <QueryErrorState label={group.label.toLowerCase()} onRetry={census.retry} />
      </Stack>
    );
  }
  if (count === 0) {
    // The zero-member arm opens on the SAME register as the populated arm (residual). The
    // populated arm opens with `ConfigPaneGlance` at the `focal` headline step; the old EmptyState title
    // used `text-title` — a smaller step — so the two arms opened at different registers. The fix: the
    // glance IS the pane's heading and the EmptyState carries the teaching below it.
    return (
      <Stack data-collection={group.id} data-slot="config-collection-landing" gap="section">
        <ConfigPaneGlance blurb={true} group={group} level={2} />
        <EmptyState
          // A library a file can fill offers the import beside the create: an empty library is where one arrives.
          action={
            <Row align="center" gap="field" justify="center" wrap={true}>
              <CollectionCreate collection={collection} />
              {collection.importFile === undefined ? null : <ImportButton door={collection.importFile} />}
            </Row>
          }
          // THE READER WITH NOTHING GETS THE MOST TEACHING, NOT THE LEAST. The glance above names
          // the library and states its purpose; the empty state teaches that it IS empty and offers the verb.
          description={collection.emptyText}
          measure="wide"
          // `p` NOT `h2`: the heading is already above in ConfigPaneGlance; a second h2 here invents structure.
          title={collectionEmptyTitle(group.label)}
          titleAs="p"
        />
      </Stack>
    );
  }
  return (
    // THE LANDING IS THE PANE'S COLUMN, NOT A BLOCK INSIDE IT (the mock design §5.4). `min-h-0 flex-1` binds
    // it to the CONTENT pane's own scroller: this column takes the pane's free space, and each library's `VirtualList`
    // takes this column's. When the chrome above leaves less than the list's floor, the list holds its floor and
    // overflows this box into the pane's scroller (overflow is visible), so the pane scrolls the window into view.
    <Stack minHeight="shrinks" grow={true} data-collection={group.id} data-slot="config-collection-landing" gap="section">
      {/* `level={2}`: this glance IS the pane's identity, so its name is the pane's heading. */}
      <ConfigPaneGlance blurb={true} group={group} level={2} />
      <CollectionControlRow collection={collection} filter={filter} label={group.label} onFilterChange={setFilter} />
      {/* THE FACTS THE ROWS DO NOT STATE. A settling read (`undefined`) draws no facts at all — the
          same "not a verdict" discipline the count arms follow — and a library that declares none simply
          lands on its glance, its controls and its rows. */}
      {insights === undefined || insights.length === 0 ? null : <CollectionInsightList insights={insights} />}
      {/* THE MEMBERS. The contribution's own rows, its own query, its own row anatomy — the host learns
          nothing about what a member IS. The boundary moved here with them: `collection.list` suspends on the
          library's read, and an error inside it is the library's to retry, not the pane's to swallow. */}
      <QueryBoundary
        resetKeys={[group.id, filter]}
        fallback={<Skeleton width="full" height="row" />}
        renderError={(_error, retry): ReactElement => <QueryErrorState label={group.label.toLowerCase()} onRetry={retry} />}
      >
        {collection.list({
          selectedId: selection?.kind === group.id ? selection.memberId : null,
          onSelect: (memberId): void => selectCollectionMemberFromList(group.id, memberId),
          filter,
        })}
      </QueryBoundary>
    </Stack>
  );
}

/** The host draws filter, bulk selection, create and import from contribution data. */
function CollectionControlRow({
  collection,
  label,
  filter,
  onFilterChange,
}: {
  readonly collection: CollectionContribution;
  readonly label: string;
  readonly filter: string;
  readonly onFilterChange: (next: string) => void;
}): ReactElement {
  const filterRef = useRef<HTMLInputElement>(null);
  return (
    <Container width="full">
      <Row align="center" wrap={true} data-slot="collection-control-row" gap="field">
        {/* The local filter is not the settings index's jump search; its field floor wraps peer commands before the typing area collapses. */}
        <Row align="center" minWidth="shrinks" floor="field" grow={true} cap="fit">
          <Input
            ref={filterRef}
            aria-label={collectionFilterName(label)}
            onValueChange={onFilterChange}
            placeholder={`Filter ${label.toLowerCase()}…`}
            value={filter}
          />
        </Row>
        {filter === "" ? null : (
          <Button
            variant="ghost"
            size="sm"
            type="button"
            onClick={(): void => {
              onFilterChange("");
              filterRef.current?.focus();
            }}
          >
            {CLEAR_FILTER_NAME}
          </Button>
        )}
        <CollectionBulkToggle collection={collection} />
        {/* CREATE IS THE ROW'S ONE PRIMARY (C-2's no-aggregate-primary ruling is about the WELCOME, not here):
          it is the library's own verb, on the library's own pane. */}
        <CollectionCreate collection={collection} inBand={true} />
        <CollectionOverflow collection={collection} />
      </Row>
    </Container>
  );
}

/** The create verb's button. A collection that declares `create.askName` swaps the button for an inline name
 *  field (Create / Cancel in place; Enter submits, Escape cancels). `useRun` is a HOOK returning the runner,
 *  called unconditionally once per rendered affordance (the contract's own discipline), which is why this is
 *  its own component. A failed create leaves the field open with what was typed; the runner calls its
 *  `onCreated` only on success. */
function CollectionCreate({ collection, inBand = false }: { readonly collection: CollectionContribution; readonly inBand?: boolean }): ReactElement {
  const { label, useRun, askName } = collection.create;
  const run = useRun();
  const [asking, setAsking] = useState(false);
  const [name, setName] = useState("");
  const [pending, setPending] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  useFocusOnSwap(nameRef, asking);
  const trimmed = name.trim();
  const cancel = (): void => {
    setAsking(false);
    setName("");
  };
  if (askName === undefined || !asking) {
    return (
      <Button onClick={(): void => (askName === undefined ? run() : setAsking(true))} type="button" {...(inBand ? { size: "sm" as const } : {})}>
        {inBand ? <Icon icon={Plus} size="sm" /> : null}
        {label}
      </Button>
    );
  }
  return (
    // In the control row the form takes its own full-width line under the other controls when the row's
    // container is narrow, so asking for a name never squeezes the filter out.
    <Stack cap="fit" minWidth="shrinks" floor={inBand ? "line" : undefined} order={inBand ? "lastUntilWide" : undefined}>
      <form
        aria-label={label}
        noValidate={true}
        onSubmit={(event): void => {
          event.preventDefault();
          if (trimmed !== "" && !pending) {
            setPending(true);
            run(trimmed, cancel, (): void => setPending(false));
          }
        }}
      >
        <Row align="center" wrap={true} gap="field">
          <Input
            aria-label={askName.fieldLabel}
            grow={true}
            floor="field"
            className="min-inline-0"
            maxLength={askName.maxLength}
            onKeyDown={(event): void => {
              if (event.key === "Escape") {
                cancel();
              }
            }}
            onValueChange={setName}
            placeholder={askName.fieldLabel}
            ref={nameRef}
            value={name}
          />
          <Row className="shrink-0" wrap={true} cap="fit" gap="field">
            <Button disabled={trimmed === "" || pending} type="submit" {...(inBand ? { size: "sm" as const } : {})}>
              {DIALOG_VERBS.create}
            </Button>
            <Button variant="ghost" onClick={cancel} type="button" {...(inBand ? { size: "sm" as const } : {})}>
              {DIALOG_VERBS.cancel}
            </Button>
          </Row>
        </Row>
      </form>
    </Stack>
  );
}

/** The bulk-select MODE toggle — host chrome, contribution state (`bulkSelect.useMode`). The selection BAR
 *  and the checkbox rows are the contribution's, inside `list`: the host draws mode ENTRY in one grammar for
 *  every library and never learns what the selection means. Its own component so the optional hook runs
 *  unconditionally for the one contribution that declares it. */
function CollectionBulkToggle({ collection }: { readonly collection: CollectionContribution }): ReactNode {
  const bulk = collection.bulkSelect;
  if (bulk === undefined) {
    return null;
  }
  return <BulkToggleButton bulk={bulk} />;
}

function BulkToggleButton({ bulk }: { readonly bulk: NonNullable<CollectionContribution["bulkSelect"]> }): ReactElement {
  const mode = bulk.useMode();
  return (
    // LABELLED, not icon-only (board 04 draws "✓ Select scripts"): entering a bulk MODE changes what every
    // row is, and a bare glyph beside four other controls is not a name a reader can act on.
    <Button aria-pressed={mode.active} variant="ghost" onClick={mode.toggle} size="sm" type="button">
      <Icon icon={ListChecks} size="sm" />
      {bulk.label}
    </Button>
  );
}

/** Import owns the only library overflow action. */
function CollectionOverflow({ collection }: { readonly collection: CollectionContribution }): ReactNode {
  const door = collection.importFile;
  return door === undefined ? null : <ImportOverflow door={door} />;
}

// The empty library's import: the same runner as the overflow's item, as a button of its own.
function ImportButton({ door }: { readonly door: NonNullable<CollectionContribution["importFile"]> }): ReactElement {
  const run = door.useRun();
  return (
    <FileTrigger
      accept={door.accept}
      onFilesSelected={([file]): void => {
        if (file !== undefined) {
          run(file);
        }
      }}
    >
      {({ open }): ReactElement => (
        <Button onClick={open} type="button" variant="outline">
          <Icon icon={Upload} size="sm" />
          {door.label}
        </Button>
      )}
    </FileTrigger>
  );
}

function ImportOverflow({ door }: { readonly door: NonNullable<CollectionContribution["importFile"]> }): ReactElement {
  const run = door.useRun();
  return (
    // The FileTrigger wraps the MENU, never sits inside its popup: its `<input type="file">` is a real
    // element, and a popup that unmounts on the item's own click would take the input with it before the
    // picker could open. Outside, the input is a stable sibling and `open()` survives the close.
    <FileTrigger
      accept={door.accept}
      onFilesSelected={([file]): void => {
        if (file !== undefined) {
          run(file);
        }
      }}
    >
      {({ open }): ReactElement => (
        <Menu>
          <MenuTrigger
            render={
              <Button aria-label={CONFIG_MORE_LIBRARY_ACTIONS_NAME} variant="ghost" size="sm" square={true}>
                <Icon icon={EllipsisVertical} size="sm" />
              </Button>
            }
          />
          <MenuPopup align="end">
            <MenuItem onClick={open}>
              <Icon icon={Upload} size="sm" />
              {door.label}
            </MenuItem>
          </MenuPopup>
        </Menu>
      )}
    </FileTrigger>
  );
}

/** A door draws once per member. Two facts about one member share its id, and the second would repeat the first door's text on the next line. */
function isFirstDoorTo(insights: readonly CollectionInsight[], memberId: CollectionMemberId, at: number): boolean {
  return insights.findIndex((other) => other.open?.memberId === memberId) === at;
}

/** The library's own facts, in ONE grammar for every collection: the statement (`label` · `value`) and, when
 *  the fact is about a single member, the door that opens it.
 *
 *  A ROW IS DATA UNLESS IT HAS A DOOR, which is the whole point of: what this replaced was twelve
 *  chips that LOOKED like targets and were text, over members the LIST was already showing. So a fact with
 *  no `open` renders as a labelled value — no border, no hover, nothing that reads as pressable — and a fact
 *  WITH one renders a real `Button` whose accessible name is the contribution's own ("Open strip ooc"). The
 *  host never learns what a fact means; it draws `label · value · door` blind. */
function CollectionInsightList({ insights }: { readonly insights: readonly CollectionInsight[] }): ReactElement {
  return (
    <Stack data-slot="config-library-insights" gap="field" order="lastWhenShort">
      {insights.map((insight, at) => (
        <Row align="center" minWidth="shrinks" wrap={true} gap="field" key={insight.id}>
          <Row align="center" minWidth="shrinks" wrap={true} cap="fit" gap="field">
            <Text as="span" voice="kicker">
              {insight.label}
            </Text>
            <CountText>{insight.value}</CountText>
          </Row>
          {insight.open === undefined || !isFirstDoorTo(insights, insight.open.memberId, at) ? null : (
            <Button
              aria-label={`${insight.open.label}: ${insight.label}`}
              push="inlineEnd"
              variant="ghost"
              onClick={insight.open.run}
              size="sm"
              wrap={true}
              type="button"
            >
              {insight.open.label}
            </Button>
          )}
        </Row>
      ))}
    </Stack>
  );
}
