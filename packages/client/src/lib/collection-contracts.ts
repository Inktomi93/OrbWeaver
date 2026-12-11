// Tier-4 contract home for the COLLECTION contributor seam (stickler review
// 2026-08-03 §4) — the ELEVENTH contributor family: one object LIBRARY
// (tags · regex scripts · later world-info) contributed to the Configuration workspace by its owning
// feature. It binds NO state-owned vocabulary (kind ids are host-opaque strings, member ids are opaque at
// the seam and re-branded at the owner's edge), so it is tier 4 — the `home-tile-contracts.ts` precedent.
// The `createCollectionSurface` name collision is tier-separated: that is the data-tier PAGINATION factory,
// this is the tier-4 contribution contract (review F-2).
//
// WHO DRAWS WHAT (host-controls vocabulary, C-6): the HOST (`features/config`) owns the section frame, the
// LIST band, every group band + its disclosure + create button + IMPORT trigger + filter input, the welcome,
// the context frame, and the ONE kinded selection. The CONTRIBUTION owns its rows, its member editor, its
// context body, and every query and mutation behind them. The host never learns what a member IS.
//
// LIFECYCLE CHROME (D121-D `band=Import · kebab=Export`, landed here by R2's world-info migration): the
// group band IS a collection's band in this workspace, so `importFile` is a DATA field the host renders
// (below); EXPORT stays per-member and therefore owner-rendered, inside the row's own kebab.
//
// BULK MODE follows the same split (REGX2): the MODE TOGGLE is band chrome and therefore a DATA field
// (`bulkSelect`, below), while the selection BAR and the checkbox rows are the contribution's, because they
// speak that library's own verbs. Host draws the door, owner decides what walks through it.
//
// ROOM-TIER BOUNDARY: every collection here is a USER-TIER library. Room-tier overrides (a per-chat preset
// binding, per-chat injections) never ride this seam — they stay on the chat context panel's machinery.
//
// IDENTITY LIVES ON THE GROUP (#866 S1 — owner fork F-1 closed the tuple): a
// collection is the `collection` BODY of a `ConfigGroupDefinition`, so `id · label · icon · order · blurb`
// lifted onto that state-owned base (`blurb` IS the group's `description`) and this contract keeps only what
// the library DOES. It stays tier 4 because it still binds no state vocabulary: member ids are opaque at the
// seam and re-branded at the owner's edge.
//
// DELIBERATE EXCLUSIONS, each with its why:
//  · no `anchor` field — placement is the group's `(shelf, order)` on the def (the C-5 amendment); the
//    section family needs `anchor` because ONE registry serves thirteen group hosts, a collection body is
//    consumed whole by its own group.
//  · no `owns` / partition pin — D120's partition exists because N sections patch ONE settings blob.
//    Collections write their OWN domain tables through their own verbs, so there is no shared write target
//    and importing the pin would be cargo cult. Do not "complete" the mirror.
//  · no `{dormant}` arm — every candidate collection is BUILT. If a dormant one ever registers, lift
//    `DormantDoorway` verbatim from home-tiles (marker and body are the same field).
//  · no `nav`/`search` field — cross-collection search is deferred (review F-10); per-collection filtering
//    is the host's `filter` input applied by the owner's own rows.

import type { RegexScriptId, RosterPresetId, WordListId, WorldBookId } from "@orb/kit/ids";
import type { ReactElement, ReactNode } from "react";

/** Member count above which rows are virtualized. This is a rendering budget, not the filter visibility
 *  gate: each library now has its own pane and its filter is always drawn. The old shared-scroll-
 *  column chrome budget no longer applies.
 */
export const COLLECTION_LARGE_GROUP = 30;

/** ═══ `COLLECTION_WINDOW_MAX_HEIGHT` WAS RE-BOUND, NOT RETUNED, AND THEN DELETED (the mock design §5.4) ══
 *  It was `"max-h-(--height-scroll-lg)"` — a 384px CAP, spelled once for all three row files. Its premise: three collapsible
 *  bands shared ONE list scroll column, so an uncapped first library pushed every sibling band below the
 *  fold. The owner moved the members into their own pane, so there are no siblings to protect.
 *
 *  The constant could not be deleted on its own, and that was a fact about the sealed primitive rather than
 *  a preference: `@orb/ui/virtual-list` asserts a BOUNDED scroll box at mount (`assertBoundedScrollHeight`,
 *  `virtual-list.tsx`) and THROWS when the box measures over 3× the viewport. So the fix was a RE-BIND — the
 *  bound is the CONTENT pane's own `overflow-y-auto overscroll-contain` box now, reached by flex rather than by a number: the
 *  landing is a `min-h-0 flex-1` column inside that pane and each library's windowed arm is `min-h-0 flex-1`
 *  inside the landing, which is the `character-library-body.tsx` chain verbatim. The window is therefore as
 *  tall as the pane at every width instead of 384px at all of them, and the row past the old fold is
 *  reachable (the stranded-tail class). Nothing re-spells a height, so there is nothing left to home. */

/** A collection member: the one id kind each of the host's libraries holds. The host never reads which kind a member is;
 *  the owner parses it in its own id space. */
export type CollectionMemberId = RegexScriptId | RosterPresetId | WordListId | WorldBookId;

/** ONE library-level FACT the landing states — what is TRUE OF THE LIBRARY, in the library's own words,
 *  and (when the fact is about one member) a real door to it.
 *
 *  ═══ WHY THIS REPLACED THE PREVIEW WALL (owner ruling 2026-09-02) ══════════════════════════
 *  The landing used to draw a ranked top-N chip WALL. Measured on the live surface: with Tags active,
 *  CONTENT's only interactive element was "New tag" — the twelve chips were inert text restating the
 *  twelve rows the LIST already showed in the same order, and "+16 more" named sixteen members reachable
 *  from nowhere on that pane. Two defects in one anatomy: IA single-homing broken (two renderings of one
 *  list, free to diverge the moment the sort changes) and affordance-shaped text that is not an
 *  affordance. The ruling: the landing states what the LIST structurally CANNOT — attachments and scopes,
 *  what changed recently, what is used nowhere — and every affordance on it is a real door.
 *
 *  SO A FACT IS DATA FIRST AND A DOOR ONLY WHEN IT HAS ONE. `label` + `value` are a statement (a census, a
 *  scope, a date); `open` is present only when the fact is ABOUT a single member, and then it opens that
 *  member's own editor. A fact with no single subject renders as the statement alone — data is not an
 *  affordance and must not dress as one, which is the half of the finding a "make the chips clickable" fix
 *  would have missed.
 *
 *  IT IS THE CONTRIBUTION'S KNOWLEDGE, NOT THE HOST'S: only the tag library knows what "used nowhere"
 *  means, only world-info knows what "attached everywhere" means. The host draws `label · value · door` in
 *  ONE grammar for every library and learns nothing about members — the `create`/`importFile` posture. */
export interface CollectionInsight {
  /** Stable within one library — the row's React key, never rendered. */
  readonly id: string;
  /** What the fact is about, in the library's own vocabulary ("Runs in every chat", "Used nowhere"). */
  readonly label: string;
  /** The fact itself, already formatted by the owner ("3 books", "none", "4m ago"). The host renders it as
   *  a `CountText` and never computes or units it. */
  readonly value: string;
  /** The DOOR — present ONLY when this fact is about ONE member, and then it opens that member's editor
   *  (the owner calls its own `selectCollectionMember`; the host never learns which member it was).
   *  `label` is the control's whole accessible name, so it names what it opens rather than repeating the
   *  fact. `memberId` is the member the door opens: two facts about one member share it, and the host draws
   *  that door once, on the first of them. Two members can share a name, so the label never tells them apart. */
  readonly open?: { readonly label: string; readonly memberId: CollectionMemberId; readonly run: () => void };
}

/** ONE library's member CENSUS as the host knows it — the number, or why there is no number.
 *
 *  IT MODELS FAILURE BECAUSE ABSENCE ALONE IS A LIE. This was a bare `number | undefined`, so a census
 *  whose read had FAILED and one that had not landed yet were the same value, and every host arm that
 *  branches on the count was structurally unable to tell them apart: the landing rendered its populated
 *  layout — glance, hint, create verb — over a library it could not count, with no failure said and no way
 *  to retry. The `undefined` ⇒ "settling, draw no verdict" ruling those surfaces record SURVIVES; what
 *  changed is its INPUT, because it was minted when the contract could not express a failed read at all.
 *
 *  `count` STILL LEADS, and it is not subordinate to `failed`: a refetch that fails over a warm cache
 *  leaves a real number beside `failed: true`, and a host that has a number states it. The failure arm is
 *  for the read that produced NO number — `count === undefined && failed`.
 *
 *  `retry` is part of the channel rather than the surface's own business for the same reason the count is:
 *  only the contribution knows which query answered, so only the contribution can re-ask it. The host calls
 *  it from the failure arm and nowhere else. */
export interface CollectionCount {
  /** The member count, or `undefined` while the read has not produced one (settling OR failed). */
  readonly count: number | undefined;
  /** The read FAILED, as distinct from having not landed. */
  readonly failed: boolean;
  /** Re-asks the read behind {@link count} and any rows read that failed beside it — the failure arm's door. The rows
   *  mount when the count lands, so one press must leave no second failure behind. `useCollectionCount` in `#data` builds it. */
  readonly retry: () => void;
}

/** What the host hands a collection's LIST half. */
export interface CollectionListView {
  /** Selection arrives KIND-PRE-BOUND: non-null only when the selected member belongs to THIS collection. */
  readonly selectedId: CollectionMemberId | null;
  /** The host's mixed-kind `selectFromList`, kind pre-bound (writes the selection AND closes an open LIST
   *  slide-over — the drill-store dual-write, unchanged). */
  readonly onSelect: (memberId: CollectionMemberId) => void;
  /** The host's per-group filter box, verbatim (`""` = no filter). The BOX is host chrome (one grammar for
   *  every group, shown by count); applying it is the owner's, because the owner is the only party that
   *  knows what its rows are made of. */
  readonly filter: string;
}

// What the host hands a collection's CONTENT / CONTEXT halves for one selected member.
interface CollectionDetailView {
  /** A member id of any library at the seam; the owner re-brands through its own id schema (the stamped-id posture — the same
   *  trade every drill store already makes at `P extends string`). */
  readonly memberId: CollectionMemberId;
}

/** A drilled member's way back: the button's whole accessible name and visible text, and what pressing it does. */
export interface DrillBack {
  readonly label: string;
  readonly onClick: () => void;
}

/** What the host hands the member's EDITOR specifically ({@link CollectionContribution.detail}) — the
 *  detail view plus the ONE thing the editor needs and cannot know: the way back to the library it was drilled into from.
 *
 *  ═══ WHY THE EDITOR GETS A FIELD THE CONTEXT ARM DOES NOT (the mock design §3.4) ═══════════════════════
 *  The boards draw ONE drill row — `← Back to <library>` · the member's NAME · the member's own verbs — and
 *  the member surface is the only party that can draw it, because the NAME has exactly one author: every
 *  surface renders it as its own `h2`. So the exit travels down to the surface instead of the name travelling up to
 *  the host. The host builds the Back once, for its pending arm and for every member surface, so its words and its
 *  focus return to the row cannot differ between them; the contribution never learns the group id and still never
 *  learns what a member IS.
 *
 *  The CONTEXT arm keeps the bare {@link CollectionDetailView}: it draws no exit (the pane is beside the
 *  member, not a rung above it), and a field it cannot use would read as one it should. */
export interface CollectionMemberView extends CollectionDetailView {
  readonly back: DrillBack;
}

// A selected collection member explicitly has context content or its own explanatory empty state.
type CollectionContext =
  | {
      readonly kind: "body";
      /** The CONTEXT BAND's title while a member of this collection is open — REQUIRED, so a new collection
       *  cannot ship voiceless. It names what the pane ANSWERS, in this collection's own words ("Where it
       *  runs"), never the word "Details": the mock's band said "WHERE IT RUNS", and the generic default
       *  named nothing while two sibling arms below it spoke two different grammars (side-eye 2026-08-03
       *  P3). Same discipline as `ContextEmptyArm`'s no-default rule, one tier down. */
      readonly title: string;
      readonly render: (view: CollectionDetailView) => ReactNode;
      /** What the open member IS (its provenance, the warnings about its own contents), drawn on the About tab under the
       *  group's line. `render` answers where the member is used and stays under the arm's title. */
      readonly about?: (view: CollectionDetailView) => ReactNode;
    }
  | { readonly kind: "none"; readonly title: string; readonly description: string };

/** A feature-contributed member COLLECTION. A feature raises one; the config host skims it — the host
 *  imports ZERO contributors, so adding a library to Configuration is forever ONE co-located file plus ONE
 *  array member at the door (G8). */
export interface CollectionContribution {
  /** The zero-member group's dashed one-liner ("No tags yet."). Collection-owned for the same reason the
   *  `none` context copy is: a host-generic "nothing here" reads as unbuilt (empty states are load-bearing). */
  readonly emptyText: string;
  /** The group count for the band ("TAGS · 412") — a cache-first hook, same call discipline. It also drives
   *  the host's filter affordance at {@link COLLECTION_LARGE_GROUP}.
   *
   *  ═══ THE OPTIONAL-HOOK LAW FOR EVERY HOST OF THIS SEAM (P0, 2026-09-02) ═══════════════════
   *  This field and {@link insights} are OPTIONAL HOOKS, so a contribution's hook SET is part of its
   *  identity: a library that has library-level facts to state declares one and its neighbour may not.
   *  (Measured on the pair that existed when this was minted: tags/regex/world-info declared a preview
   *  wall and rosters did not.) "Called unconditionally in a
   *  fixed position" is therefore a claim about ONE CONTRIBUTION'S FIBER, never about the component that
   *  draws it. **A host that renders a per-collection component MUST key it by the collection's group id**
   *  — otherwise React reuses one fiber across a switch, the hook count changes mid-fiber, and the
   *  "Rendered fewer/more hooks than expected" invariant violation escapes every route boundary and
   *  white-screens the whole shell (measured: switching Tags→Rosters on the config CONTENT landing; the
   *  Tags→Regex pair survived only because those two happen to declare equal hook counts). Both host sites
   *  key today: `config-content-surface.tsx`'s landing (the only host since the Hearth retired).
   *
   *  It answers a {@link CollectionCount}, never a bare number: a census that FAILED and one still settling
   *  are different states and the host draws different arms for them. */
  readonly useCount?: () => CollectionCount;
  /** The library's own LANDING FACTS (see {@link CollectionInsight}) — what the CONTENT pane says about a
   *  populated library, and the one thing neither the band nor the blurb nor the LIST carries: the band
   *  says how MANY, the blurb says what the library is FOR, the LIST says what is IN it, and this says what
   *  is TRUE of it.
   *
   *  OPTIONAL, and honestly so: a library with nothing library-level to say declines, and its landing is
   *  name + blurb + the create verb. `undefined` from `useInsights` takes the same arm as a declined field
   *  (the read has not landed) — a landing that flashed an empty fact list would be worse than one that
   *  never drew it.
   *
   *  `useInsights` MUST be exactly ONE cache-first `useQuery` over the SAME key the collection's other hooks
   *  read, like {@link useCount}: these facts are a second READING of the list the roster already loaded,
   *  never a second request. It is also an OPTIONAL HOOK — see the keying law on {@link useCount}. */
  readonly insights?: { readonly useInsights: () => readonly CollectionInsight[] | undefined };
  /** The OPEN member's own name, for the mobile pushed frame's topbar title (the config section's
   *  `useSelectionTitle` — side-eye P2: a pushed detail must name the MEMBER, not the section). A hook over
   *  the member id, same call discipline as {@link useCount}: cache-first, non-suspending, `undefined`
   *  while the read has not landed — and `undefined` is what the host falls back to the group's own
   *  singular `label` on, which is honest ("Tag") rather than blank.
   *
   *  MUST be exactly ONE cache-first `useQuery` (like {@link useCount}): the host calls the OPEN member's
   *  kind only, so a kind switch swaps WHICH implementation runs. Identical hook shapes make that a change
   *  of query key rather than a change of hook set — the reason this can resolve without a keyed remount.
   *
   *  REQUIRED, and that is the same law stated in the type (the class): the caller is
   *  `useConfigSelectionTitle`, which runs inside a PERSISTENT host it cannot key, so an OPTIONAL field
   *  makes the call `useMemberTitle?.()` — a hook whose EXISTENCE varies by contribution. Switching from a
   *  collection that declares it to one that does not would change the hook COUNT mid-mount, which React
   *  answers with a crash rather than a fallback. It passes today only because all four contributions
   *  happen to declare it; the pin that keeps it that way is a compile fact, not a convention. A collection with nothing better to say returns
   *  `undefined` from the hook — the fallback arm is a VALUE, never an absent field. */
  readonly useMemberTitle: (memberId: CollectionMemberId | null) => string | undefined;
  /** The group's rows — OWNER-rendered (its own query, its own row anatomy under the §12.2 row-action
   *  grammar + G6), inside the host's group frame, and mounted ONLY while the group is expanded. */
  readonly list: (view: CollectionListView) => ReactNode;
  /** The create verb as DATA — the host renders it in its own chrome grammar (the `ModalDefinition.trigger`
   *  precedent: self-declare, host places), at the group band AND in the group's empty slot. `label` is the
   *  affordance's accessible name ("New tag").
   *
   *  `useRun` is a HOOK returning the runner, not a bare `run`: a definition is a module-level value, so a
   *  plain function could never reach the owner's mutation — every real create verb is a mutation plus a
   *  selection write. The host calls it unconditionally, once, per rendered affordance. REQUIRED (not
   *  optional) so the call is never a conditional hook: a library you cannot add to is not a library.
   *
   *  `askName` makes the host swap the button for an inline name field before it runs: the runner then
   *  receives the trimmed, non-empty name, an `onCreated` it calls only when the create succeeded (a
   *  failure keeps the field open with the typed name) and an `onSettled` it calls when the request ends
   *  either way (the host holds Create disabled until then). `fieldLabel` is the field's accessible name and
   *  `maxLength` the contract's name cap. Absent, the runner fires at once with no arguments. */
  readonly create: {
    readonly label: string;
    readonly useRun: () => (name?: string, onCreated?: () => void, onSettled?: () => void) => void;
    readonly askName?: { readonly fieldLabel: string; readonly maxLength: number };
  };
  /** The optional IMPORT door, declared as DATA exactly like {@link create} — the host draws a ghost
   *  `Upload` trigger in the group band beside the `+`, and the FileTrigger/accept plumbing stays one
   *  grammar for every collection that has one. This is D121-D's `band=Import · kebab=Export` anatomy
   *  landing on the group band: in this workspace the group band IS the collection's band, so a
   *  contribution rendering its own import button inside the ROW area would be the second chrome grammar
   *  C-4 exists to forbid. Export stays the row's own kebab arm (owner-rendered, per-member).
   *
   *  OPTIONAL, unlike `create`: a library you cannot ADD to is not a library, but a library with no portable
   *  single-entity file genuinely has nothing to import. Production `LIFECYCLE_DOORS` in
   *  `packages/server/src/entry/compose/portability.ts` records each family's doors and explicit no-door reasons.
   *  `label` is the trigger's accessible name AND its tooltip; `accept` is the file-picker filter; `useRun`
   *  is a HOOK returning the runner for the same reason `create.useRun` is. `dialog` is the surface a runner that asks
   *  before it writes hands its file to; the host draws it on every arm of the landing, the empty one included, so an
   *  import from an empty library has somewhere to land. */
  readonly importFile?: {
    readonly label: string;
    readonly accept: string;
    readonly useRun: () => (file: File) => void;
    readonly dialog?: () => ReactElement;
  };
  /** The optional BULK-SELECT mode, declared as DATA exactly like {@link create} and {@link importFile} — the
   *  host draws a pressed-state ghost toggle in the group band and the CONTRIBUTION owns both the mode state
   *  and everything the mode changes (checkbox rows, the `SelectionBar`, the batch verbs behind it).
   *
   *  WHY THE TOGGLE IS THE HOST'S AND THE BAR IS NOT: the group band IS this collection's chrome (C-4 — a
   *  contribution drawing its own band-class control inside the ROW area is the second chrome grammar this
   *  seam exists to forbid), so mode ENTRY belongs to the host, in one grammar, in one place, for every
   *  collection. The selection bar is not band chrome: it is a per-selection surface that appears under the
   *  rows and speaks the owner's own verbs (`character-bulk-bar` is the precedent), so it stays inside
   *  `list`. The host never learns what the selection MEANS.
   *
   *  `useMode` is a HOOK for the same reason the other two runners are — a definition is a module-level
   *  value, so the mode state has to be reachable through a hook the host calls unconditionally, once.
   *  `active` drives `aria-pressed`; `label` is the trigger's accessible name AND its tooltip.
   *
   *  FOR THE NEXT ADOPTER (tag, world-info): nothing here is regex-specific. Declare the field, own a mode
   *  flag, and render your own bar + checkbox rows inside `list` — the band half is already built. */
  readonly bulkSelect?: { readonly label: string; readonly useMode: () => { readonly active: boolean; readonly toggle: () => void } };
  /** CONTENT for a selected member of this kind — the full editor, owner-rendered, mounted, no popups, and the
   *  DRILL ROW above it: the surface draws `DetailHeader` with the {@link CollectionMemberView#back} it is handed, the
   *  member's name, and the member's own verbs (§3.4). */
  readonly detail: (view: CollectionMemberView) => ReactNode;
  /** CONTEXT for a selected member of this kind (see {@link CollectionContext}). */
  readonly context: CollectionContext;
}
