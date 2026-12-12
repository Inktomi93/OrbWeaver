// The app-shell layout store: which rail section is active, the per-section side-panel override map,
// and which rail-triggered modal (if any) is open. `openModal` is deliberately NOT persisted.
//
// Also homes the shell's layout vocabulary unions (SectionId/ModalSlotId/PanelName/PanelMode) — state
// owns them so app-shell (feature) imports from state, never the reverse.

import { isPlainObject } from "@orb/kit/guards";
import { readOwnKey } from "@orb/kit/objects";
import { joinViewTransition, withViewTransition } from "../lib/view-transition.ts";
import { consumeReturnFocus } from "./chat-return-store.ts";
import { healCorpusModeFrom } from "./corpus-mode-store.ts";
import { createPersistedStore } from "./create-persisted-store.ts";
import type { ModalSlotId } from "./modal-slot-ids.ts";
import { MODAL_CONTENT_LIFETIME } from "./modal-slot-ids.ts";
import type { OverlayPanelRequest, PanelMode, PanelName } from "./panel-resolve.ts";
import { PANEL_MODES } from "./panel-resolve.ts";
import type { SectionId } from "./section-ids.ts";
import { isSectionId, RETIRED_SECTION_HEAL } from "./section-ids.ts";

// The settings deep-link seam (`settingsCategory`/`settingsSubcategory`/`openSettingsTo`) RETIRED with the
// config revamp (#866 S1): the settings modal is gone, Settings is the Configuration SECTION, and its group
// navigation — including the deep-link target — homes in `config-nav-store.ts` (`openConfigTo`). This
// store carries only cross-cutting shell state again.

/** One section's panel overrides — a sparse map; an absent (section, panel) resolves to the section
 *  registry's `panelDefaults`. */
type SectionPanels = Partial<Record<PanelName, PanelMode>>;
type PanelOverrides = Partial<Record<SectionId, SectionPanels>>;

interface ShellState {
  readonly activeSection: SectionId;
  readonly panelOverrides: PanelOverrides;
  readonly openModal: ModalSlotId | null;
  /** Opaque "open this tab" request the active content's context surface interprets. Transient. */
  readonly contextTab: string | null;
  /** Mounted context-tab ids published for the dev navigation bridge. Empty means no tabbed surface. */
  readonly contextTabIds: readonly string[];
  /** Human-visible labels keyed by the published ids; transient. */
  readonly contextTabLabels: Readonly<Record<string, string>>;
  /** Which side panel is open as a slide-over — mobile sheet OR narrow-desktop auto-overlay; `null` = no
   *  request, so the regime's default shows (content, the section's docked default, or — on mobile with
   *  nothing selected — the LIST as the screen); `"none"` = the user closed it explicitly. Device-state,
   *  transient, and reset on section change. */
  readonly openOverlayPanel: OverlayPanelRequest;
  /** The shell's viewport regime, published by app-shell (the sole `useIsMobileViewport` home) so
   *  `#state` projections can branch on viewport WITHOUT importing the matchMedia hook
   *  (`no-raw-matchmedia` bars it outside app-shell). Device-transient, never persisted.
   *
   *  THE `false` BELOW IS A PRE-MOUNT DEFAULT, NOT A DEVICE ANSWER, and `useShellLayout` seeds the real
   *  one DURING ITS OWN RENDER so no reader in the shell's first commit ever sees it (a
   *  passive-effect-only publish landed after the subtree's layout effects, and the config LIST's
   *  once-per-mount arrival default acted on the stale desktop reading). */
  readonly mobileViewport: boolean;
  /** The shell-narrow regime (≤64rem, wider than `mobileViewport`'s 48rem) — published the same way, by
   *  the sibling `useIsShellNarrowViewport` hook. Drives `resolvePanelMode`'s auto-overlay: a `docked`
   *  resolution downgrades to a CLOSED slide-over (`collapsed`) while narrow, opening to `overlay` only on
   *  demand, and restoring the dock on re-widen. Device-transient, never persisted. */
  readonly narrowViewport: boolean;
  /** The content column has shrunk to its floor, so CONTEXT floats over it instead of docking (`contextAutoOverlay`). Published the
   *  same way, from the shell's measured sentinel, so a feature projection resolves CONTEXT's mode without importing app-shell.
   *  Device-transient, never persisted. */
  readonly contextContentConstrained: boolean;
}

/** Only the layout preference persists — `openModal` is transient (never reopen a modal on reload). */
interface PersistedShellState {
  readonly activeSection: SectionId;
  readonly panelOverrides: PanelOverrides;
}

// The BORN default is HOME (owner decision H1 = D-1 — ONE coupled ruling with the chat landing slimming
// to a no-selection state): the app opens on the landing that HAS a launcher instead of on a section
// whose content is "nothing selected". `activeSection` is persisted, so this only ever affects a fresh
// install / cleared storage — an existing user keeps their last section, and `isSectionId` already
// validates the stored value against the tuple, so no persist-version bump is needed.
const DEFAULT_STATE: ShellState = {
  activeSection: "home",
  panelOverrides: {},
  openModal: null,
  contextTab: null,
  contextTabIds: [],
  contextTabLabels: {},
  openOverlayPanel: null,
  mobileViewport: false,
  narrowViewport: false,
  contextContentConstrained: false,
};

// v2: the persisted shape changed from a single global panel pair to per-section `panelOverrides`.
const PERSIST_VERSION = 2;

/** The stored `activeSection`, healed: a live id passes through, a RETIRED id lands on its successor (and on
 *  its Corpus mode, when the retired section became one), and anything else degrades to the born default. */
function resolveStoredSection(v: unknown): SectionId {
  if (isSectionId(v)) {
    return v;
  }
  const healed = typeof v === "string" ? readOwnKey(RETIRED_SECTION_HEAL, v) : undefined;
  if (typeof v !== "string" || healed === undefined) {
    return DEFAULT_STATE.activeSection;
  }
  healCorpusModeFrom(v);
  return healed;
}

function isPanelMode(v: unknown): v is PanelMode {
  return typeof v === "string" && (PANEL_MODES as readonly string[]).includes(v);
}

// Literal-key panel patch (NOT a computed key): a computed `[panel]` widens to a string index that
// won't assign to `SectionPanels`, so branch on the field name (the old panelPatch precedent).
function patchPanels(current: SectionPanels, panel: PanelName, mode: PanelMode): SectionPanels {
  return panel === "list" ? { ...current, list: mode } : { ...current, context: mode };
}

/** Write one (section, panel) override, preserving every other section + the section's other panel. */
function withOverride(overrides: PanelOverrides, section: SectionId, panel: PanelName, mode: PanelMode): PanelOverrides {
  const next = { ...overrides };
  // Index assignment (not a literal computed key) — assignable to the Partial Record.
  next[section] = patchPanels(overrides[section] ?? {}, panel, mode);
  return next;
}

/** Keep only recognized section → panel → mode entries from an untrusted persisted blob. */
function sanitizeOverrides(v: unknown): PanelOverrides {
  if (!isPlainObject(v)) {
    return {};
  }
  const out: PanelOverrides = {};
  for (const [section, panels] of Object.entries(v)) {
    if (!(isSectionId(section) && isPlainObject(panels))) {
      continue;
    }
    const raw = panels;
    let entry: SectionPanels = {};
    const list = raw["list"];
    const context = raw["context"];
    if (isPanelMode(list)) {
      entry = patchPanels(entry, "list", list);
    }
    if (isPanelMode(context)) {
      entry = patchPanels(entry, "context", context);
    }
    out[section] = entry;
  }
  return out;
}

/** Any unknown/corrupt persisted blob degrades to the default layout. */
function migrate(persisted: unknown): ShellState {
  if (!isPlainObject(persisted)) {
    return DEFAULT_STATE;
  }
  const p: Partial<Record<keyof PersistedShellState, unknown>> = persisted;
  return {
    activeSection: resolveStoredSection(p.activeSection),
    panelOverrides: sanitizeOverrides(p.panelOverrides),
    openModal: null,
    contextTab: null,
    contextTabIds: [],
    contextTabLabels: {},
    openOverlayPanel: null,
    mobileViewport: false,
    narrowViewport: false,
    contextContentConstrained: false,
  };
}

const useShellStore = createPersistedStore<ShellState, PersistedShellState>("shell", (): ShellState => DEFAULT_STATE, {
  version: PERSIST_VERSION,
  migrate,
  partialize: (s): PersistedShellState => ({
    activeSection: s.activeSection,
    panelOverrides: s.panelOverrides,
  }),
});

// ── The write API — intent-named module actions (the store handle never escapes this file). ──

/**
 * THE ONE DOOR FOR A CONTENT SWAP (UI-Arch §4a) — every `#state` action that replaces what the
 * CONTENT pane shows (section · room · library entity) writes through here, never through
 * `withViewTransition` directly, because a swap owes TWO things: the hand-driven crossfade (the router
 * cannot fire at a constant route — `lib/view-transition.ts`), and the FLOAT LIFETIME. The transition
 * captures `.shell-content` alone and modals portal to a root that is a SIBLING of the grid, so a swap
 * neither hides nor captures an open float: it keeps painting over content it no longer describes.
 * Whether it may is a product rule, declared per slot in `MODAL_CONTENT_LIFETIME` and applied HERE — one
 * tier above `#lib` (reading the modal slot from the transition util would be an upward import) and one
 * below the features (which would each have to remember it — the "two-line intent written twice" shape
 * `resumeChat` was minted to delete).
 *
 * DECIDED SYNCHRONOUSLY, APPLIED IN THE CALLBACK — not the same moment. `withViewTransition` defers (and
 * coalesces) its callback into a later task, so a float opened BETWEEN the raise and the callback belongs
 * to the NEW content and must survive: navigate-then-open-a-modal-for-the-destination is an ordinary
 * intent. So the slot is read NOW and the
 * write re-checks it is still the open one; applying it inside the callback keeps the removal and the new
 * content in ONE commit. A content-scoped def's `onClose` does not fire here, by the rule that already
 * governs the host swapping one modal body for another (`openImageEdit`) — every such opener seeds its
 * own subject on the way in, which is what keeps a re-open honest.
 */
export function withContentSwap(update: () => void): void {
  const openSlot = useShellStore.getState().openModal;
  const stranded = openSlot !== null && MODAL_CONTENT_LIFETIME[openSlot] === "content" ? openSlot : null;
  withViewTransition(() => {
    if (stranded !== null && useShellStore.getState().openModal === stranded) {
      useShellStore.setState({ openModal: null }, false, "shell/dismissContentScopedModal");
    }
    update();
  });
}

/** Switch the active rail section. Also closes any open slide-over — a rail-tab tap
 *  must land on the new section's own layout, never carry the prior section's open sheet/overlay across. */
export function setActiveSection(id: SectionId): void {
  consumeReturnFocus();
  // A rail-section swap is an in-app pane change at a constant route, so the router's VT never fires —
  // drive it by hand (and drop any CONTENT-scoped float with it) so every writer of the section inherits
  // both halves for free.
  withContentSwap(() => {
    useShellStore.setState({ activeSection: id, openOverlayPanel: null }, false, "shell/setActiveSection");
  });
}

/** Set the active section's explicit mode for one panel (dock ⇄ overlay ⇄ collapse). */
export function setPanelMode(panel: PanelName, mode: PanelMode): void {
  const { activeSection, panelOverrides } = useShellStore.getState();
  useShellStore.setState({ panelOverrides: withOverride(panelOverrides, activeSection, panel, mode) }, false, "shell/setPanelMode");
}

export function openModal(id: ModalSlotId): void {
  useShellStore.setState({ openModal: id }, false, "shell/openModal");
}

/** Ask the CONTEXT panel to open a specific tab. `null` clears the request. */
export function setContextTab(tab: string | null): void {
  useShellStore.setState({ contextTab: tab }, false, "shell/setContextTab");
}

export interface PublishedContextTab {
  readonly id: string;
  readonly label: string;
}

/** Publish the mounted surface's honest id↔visible-label vocabulary for the dev navigation bridge. */
export function publishContextTabs(tabs: readonly PublishedContextTab[]): void {
  useShellStore.setState(
    {
      contextTabIds: tabs.map((tab) => tab.id),
      contextTabLabels: Object.fromEntries(tabs.map((tab) => [tab.id, tab.label])),
    },
    false,
    "shell/publishContextTabs",
  );
}

/** Non-reactive read for the dev bridge. */
export function getAvailableContextTabIds(): readonly string[] {
  return useShellStore.getState().contextTabIds;
}

/** Non-reactive read of the STORED tab request — the dev bridge's half of the landing check (#656). Paired
 *  with {@link getAvailableContextTabIds}: a stored tab that the mounted surface also publishes is the tab
 *  `useContextTabSelection` resolves as active; one it does not publish is a request that fell back. */
export function getContextTab(): string | null {
  return useShellStore.getState().contextTab;
}

/** Subscribe to shell-store changes — the dev bridge's MOUNT SIGNAL (#656). A tabbed CONTEXT surface
 *  publishes its ids from a mount effect (`useContextTabSelection`), so a bridge arm that must not act on
 *  an unmounted panel waits on THIS rather than on a clock. Returns the unsubscribe. */
export function subscribeShellState(listener: () => void): () => void {
  return useShellStore.subscribe(listener);
}

/** The mounted context surface's stable ids paired with the exact labels a human sees. */
export function getAvailableContextTabs(): readonly PublishedContextTab[] {
  const state = useShellStore.getState();
  return state.contextTabIds.map((id) => ({ id, label: state.contextTabLabels[id] ?? id }));
}

/** Reveal the CONTEXT panel on a specific tab — the intent form of the old route-closure
 *  `revealFieldInspector` (a feature fires the navigation intent; the section definition stays
 *  viewport-unaware, §5.1). It writes BOTH regime channels unconditionally because `useShellLayout`
 *  reads them mutually-exclusively — `openOverlayPanel` only in an overlay regime (mobile or
 *  narrow-auto-overlay), the `panelOverrides` dock only wide — so each write self-selects its regime and
 *  neither leaks into the other. This is the viewport-unaware equivalent of the old
 *  `if (isMobile) sheet else dock` branch, without state forking the shell's `matchMedia` homes
 *  (the app-shell viewport hooks, no-raw-matchmedia). */
export function revealContextPanel(tab?: string): void {
  // A `single`-kind CONTEXT (the Presets readout) HAS no tabs, so it names none: writing a tab id no
  // strip can resolve would be a stored lie the next tabbed section has to fall back out of.
  if (tab !== undefined) {
    setContextTab(tab);
  }
  setOpenOverlayPanel("context");
  setPanelMode("context", "docked");
}

/** Close the CONTEXT panel from anywhere — the collapse-time twin of {@link revealContextPanel}, minted for
 *  the `__orb.nav.panel` bridge action. Writes BOTH regime channels unconditionally for the SAME reason
 *  `revealContextPanel` does (see its own comment above): CONTEXT's auto-overlay-ness depends on a
 *  content-constraint read only available during render (`use-shell-layout.ts`'s `contextContentConstrained`),
 *  so a caller outside React cannot pick the one channel that is live — writing both lets whichever regime is
 *  active read its own, and the channel it does not read is simply inert. */
export function hideContextPanel(): void {
  setOpenOverlayPanel(null);
  setPanelMode("context", "collapsed");
}

/** Reveal the CONTEXT panel's tab for a drill whose BODY is ALREADY in CONTENT — a character-card facet,
 *  where the tap that opens the field also swaps CONTENT to that field's editor.
 *
 *  THE MOBILE ARM FOLDS (side-eye 2026-08-06 P1). {@link revealContextPanel}'s unconditional
 *  `setOpenOverlayPanel("context")` is right for a jump whose destination is somewhere else (the rpg
 *  Scene→Quests hop): the sheet IS the navigation. Here it is the opposite — on a phone the context pane
 *  resolves `overlay` at 100dvw and lands a full-screen sheet, with the CONTENT column behind it `inert`,
 *  OVER the very editor the tap just opened. The mock's ruling is explicit: "the CONTEXT arm folds into
 *  CONTENT on mobile — no third pane on a phone" (the config-rail mobile mock, frame 3). The
 *  TAB and the WIDE dock are still written unconditionally, so the desktop behaviour is untouched and the
 *  phone's own detail-panel toggle still opens the pane on demand — the reveal just stops doing it FOR the
 *  user at the one moment it hides what they asked for. */
export function revealContextPanelBesideContent(tab: string): void {
  setContextTab(tab);
  if (!useShellStore.getState().mobileViewport) {
    setOpenOverlayPanel("context");
  }
  setPanelMode("context", "docked");
}

/** Close the open modal. A close raised in the same task as a swap joins that swap, so the modal leaves with the outgoing content. */
export function closeModal(): void {
  joinViewTransition(() => {
    useShellStore.setState({ openModal: null }, false, "shell/closeModal");
  });
}

/** Open/close a panel's slide-over (mobile sheet OR narrow-desktop auto-overlay). A `PanelName` opens that
 *  panel and closes the other (one slide-over at a time); `"none"` is the user's explicit close; `null`
 *  RELEASES the request back to the regime default (what a selection write / section change lands, and what
 *  makes the mobile LIST-as-screen the default again once a selection clears).
 */
export function setOpenOverlayPanel(panel: OverlayPanelRequest): void {
  useShellStore.setState({ openOverlayPanel: panel }, false, "shell/setOpenOverlayPanel");
}

/** Publish the shell's current viewport regime — called from `use-shell-layout.ts` only, which owns both
 *  the `useIsMobileViewport` matchMedia read and its ARRIVAL seed (this store must never read matchMedia
 *  directly).
 *
 *  AN UNCHANGED REGIME IS NOT A STATE CHANGE, and spelling that out is what makes the arrival seed legal:
 *  `useShellLayout` publishes from a lazy `useState` initializer so the value is true for the subtree's
 *  FIRST commit, and a later mount of that hook under an already-subscribed tree would otherwise
 *  notify every shell-store reader from inside another component's render. */
export function setMobileViewport(isMobile: boolean): void {
  if (useShellStore.getState().mobileViewport === isMobile) {
    return;
  }
  useShellStore.setState({ mobileViewport: isMobile }, false, "shell/setMobileViewport");
}

/** Publish the shell's narrow-desktop regime — same caller, same seed, same unchanged-is-not-a-change rule
 *  as {@link setMobileViewport} (the sibling matchMedia read next to `useIsMobileViewport`). */
export function setNarrowViewport(isNarrow: boolean): void {
  if (useShellStore.getState().narrowViewport === isNarrow) {
    return;
  }
  useShellStore.setState({ narrowViewport: isNarrow }, false, "shell/setNarrowViewport");
}

/** Publish whether the content column is at its floor — same caller, same seed, same unchanged-is-not-a-change rule as
 *  {@link setMobileViewport}. */
export function setContextContentConstrained(constrained: boolean): void {
  if (useShellStore.getState().contextContentConstrained === constrained) {
    return;
  }
  useShellStore.setState({ contextContentConstrained: constrained }, false, "shell/setContextContentConstrained");
}

// ── The read API — narrow hooks so chrome re-renders only on the slice it reads. ──

export function useActiveSection(): SectionId {
  return useShellStore((s) => s.activeSection);
}

/** Non-rendering read of the active section, for an action that must know where the user is as it fires. */
export function activeSectionNow(): SectionId {
  return useShellStore.getState().activeSection;
}

/** The stored override for one (section, panel) — `undefined` when the user hasn't toggled it. */
export function usePanelOverride(section: SectionId, panel: PanelName): PanelMode | undefined {
  return useShellStore((s) => s.panelOverrides[section]?.[panel]);
}

/** The shell's published narrow-desktop regime (48–64rem) — raw read, for a feature-tier projection
 *  that needs to branch on it directly (mirrors `mobileViewport`'s narrow read). */
export function useNarrowViewport(): boolean {
  return useShellStore((s) => s.narrowViewport);
}

/** The shell's published MOBILE regime — the `useNarrowViewport` twin, for a `#state` projection that must
 *  branch on it without importing app-shell's matchMedia hook (`no-raw-matchmedia`). */
export function useMobileViewport(): boolean {
  return useShellStore((s) => s.mobileViewport);
}

/** Non-rendering read of the published MOBILE regime, for an action that must know it as it fires. */
export function mobileViewportNow(): boolean {
  return useShellStore.getState().mobileViewport;
}

/** The shell's published content-floor regime — the `useNarrowViewport` twin, for the CONTEXT projection. */
export function useContextContentConstrained(): boolean {
  return useShellStore((s) => s.contextContentConstrained);
}

export function useOpenModal(): ModalSlotId | null {
  return useShellStore((s) => s.openModal);
}

/** The current CONTEXT-panel tab request (opaque; `null` = the surface's default). */
export function useContextTab(): string | null {
  return useShellStore((s) => s.contextTab);
}

/** Which side panel is open as a slide-over — mobile sheet OR narrow-desktop auto-overlay (`null` = no
 *  request, the regime default shows; `"none"` = closed by the user). */
export function useOpenOverlayPanel(): OverlayPanelRequest {
  return useShellStore((s) => s.openOverlayPanel);
}
