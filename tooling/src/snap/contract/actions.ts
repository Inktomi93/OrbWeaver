// Snap's one argv-ordered browser-drive queue, kept apart from the larger run/result contract.
import type { NavMethod } from "../../floor/instrument/nav.ts";
import type { DiskSafeText, PrivateText } from "./disk-safe-argv.ts";

/** The CSS media types `--media` switches a page between. */
export const STEP_MEDIA = ["print", "screen"] as const;
type StepMedia = (typeof STEP_MEDIA)[number];

// `page` = the target page index for --pages multi-tab mode (0 when unprefixed / single-page). Every
// step/capture carries it so one flat argv-ordered list can drive N tabs in one shared context.
type StepAction =
  | { kind: "click"; selector: string }
  // A real TOUCH tap (`Input.dispatchTouchEvent` through Playwright's touchscreen), not a mouse click
  // at a touch-sized viewport. `--click` is a CDP MOUSE dispatch even under `--mobile`, so it produces
  // `pointerenter`/`mouseover` and opens a Base UI tooltip that no finger can open (#2445): every
  // touch-interaction question was answerable only from vendored source until this kind existed.
  // Refused without a touch-capable context — ops/parse.ts names why rather than silently degrading.
  | { kind: "tap"; selector: string }
  // A touch DRAG (`Input.dispatchTouchEvent` start/move/end) that scrolls a touch scroller by `dy` CSS px.
  // Chromium's `Input.synthesizeScrollGesture` does not scroll in the headless build; this does.
  | { kind: "swipe"; selector: string; dy: number }
  // The same drag along X (`dx` > 0 drags the finger left, so the content scrolls right), a touch HOLD of
  // `ms` on a selector (the long-press a context menu waits for), and a touch tap at viewport pixels `x,y`.
  | { kind: "swipe-x"; selector: string; dx: number }
  | { kind: "long-press"; selector: string; ms: number }
  | { kind: "tap-at"; x: number; y: number }
  // A touch drag that starts at viewport pixels `x,y`, moving the finger by `dx,dy` (positive scrolls the content right and down,
  // like `swipe`/`swipe-x`): the swipe for a scroller no selector names, or one a selector's centre would miss.
  | { kind: "swipe-at"; x: number; y: number; dx: number; dy: number }
  // One wheel input over viewport pixels `x,y`. It moves the pointer there and wheels, and never hovers a locator, because
  // `Locator.hover` scrolls the target and every scroller around it into view and so changes what the wheel scrolls.
  | { kind: "wheel-at"; x: number; y: number; dy: number }
  // The page's CSS media type, for a print stylesheet; it holds until a later `media` step or the page closes.
  | { kind: "media"; media: StepMedia }
  // Resize the live page's viewport (and its screen: a rotation changes both) without reloading it.
  | { kind: "resize"; width: number; height: number }
  // An iOS-shaped ON-SCREEN KEYBOARD of `height` CSS px (0 closes it). Headless Chromium never shows one,
  // so without this every phone drive measured the composer with a permanent keyboard inset of 0. It
  // shrinks `visualViewport.height` and fires its `resize` while the layout viewport stays full height,
  // which is what WebKit does and the branch `keyboard-inset.ts` exists for.
  | { kind: "soft-keyboard"; height: number }
  // `goto` set: the measured input is that `--goto` target, run inside the trace (`--motion-goto`); `selector`
  // is then null. Otherwise the input is a click on `selector`, or nothing for the entry window.
  | { kind: "motion-click"; selector: string | null; goto?: string }
  | { kind: "jsclick"; selector: string }
  | { kind: "press"; selector: string }
  | { kind: "hover"; selector: string }
  | { kind: "fill"; selector: string; value: PrivateText }
  | { kind: "key"; selector: string; key: string }
  // A BARE key (`--key Tab`) — dispatched to the page keyboard with NO focus change, which is what
  // makes a Tab WALK possible. The `selector=Key` arm above re-FOCUSES its selector before every press,
  // so N of them land N times on the same neighbour instead of walking (2026-08-16: the settings
  // dialog's tab order was unmeasurable, and the audit concluded "Tab never advances focus").
  | { kind: "keyboard"; key: string }
  | { kind: "waitfor"; selector: string }
  | { kind: "pause"; ms: number }
  | { kind: "wheel"; selector: string; dy: number }
  | { kind: "wheelburst"; selector: string; dy: number; count: number }
  // File picker and DataTransfer are separate browser protocols. Both share the path boundary and
  // receipt engine, but the action kind keeps the app feeder under test explicit.
  | { kind: "upload"; selector: string; paths: readonly string[] }
  | { kind: "drop-files"; selector: string; paths: readonly string[] };
export type Step = StepAction & { page: number };

// --goto / --open-chat / --open-character / --context-tab: SPA navigation via the app's dev nav bridge
// (window.__orb.nav). `target` is the raw flag value; the kind picks the __orb.nav method. These are
// INTERLEAVED with the interaction steps in one argv-ordered queue (see SnapAction) — a nav in the middle
// of a chain runs where it was written, not before the chain.
// The kind axis IS `_kit/nav.ts`'s NavMethod — one importable union for every probe, so a new nav verb
// lands in one place and every probe's dispatch fails to compile until it is handled.
export interface NavAction {
  kind: NavMethod;
  target: string;
  page: number;
}

/** ONE argv-ordered queue of everything that DRIVES the page before capture: bridge navigations,
 *  interaction steps, and `--eval` expressions, tagged by which they are. A flat command reads as
 *  ordered, so it must BE ordered — the old shape kept two arrays and ran every nav before every step as
 *  a CLASS, which silently reordered `--goto modal:newChat --click <create> --context-tab rpg.game` into
 *  a context-tab against the landing page (2026-08-15, one live chain lost to it), and `--eval` stayed
 *  out of the queue entirely until 2026-08-16, so `--eval A --click X` reported A's POST-click state.
 *  Every member carries `.action.page`, so per-page filtering for `--pages @<idx>` reads the same on all.
 *  Only the three ACTION-BEARING flag families live here; the pure captures (--map/--aria/--contrast/
 *  --expect-*) observe the settled surface once, after the queue drains. */
export type SnapAction =
  | { readonly type: "nav"; readonly action: NavAction }
  | { readonly type: "step"; readonly action: Step }
  | { readonly type: "eval"; readonly action: PagedExpr };

// A per-page eval keeps its argv-order expression plus the target page.
export interface PagedExpr {
  expr: string;
  page: number;
}

/** One drive-queue action that FAILED, structured (#1344).
 *
 *  Until 2026-09-04 a failed step left exactly two traces: a `STEP FAILED` line buried in the inline log,
 *  and `steps-failed=1` among the ~40 tokens of the RESULT line. A cold agent whose `--wait-for` selector
 *  was simply wrong therefore read the end card's `[perf]` console annotations as the run's findings and
 *  spent two extra calls discovering the real cause. The failure now carries enough identity to become
 *  its own FINDING row, ranked above every annotation — a failed step invalidates every capture after it.
 *  Persisted per capture in `evidence/core-capture.json`; read back by `lib/run-finding-browser.ts`. */
export interface DriveFailure {
  /** Position in this page's argv-ordered drive queue. `--wait` is -1: it runs before the queue exists. */
  readonly index: number;
  readonly kind: "step" | "nav" | "wait";
  /** The flag the operator actually typed, so the row names the argv to correct. */
  readonly flag: string;
  /** The selector/target that flag carried; null for the bare-key and pause forms, which have none. */
  readonly subject: string | null;
  /** One line: why it failed, as the browser/bridge reported it. */
  readonly reason: DiskSafeText;
}

// `named-wait` is the loading-state requirement: a region may show skeleton bars only beside words that
// name the wait (a live region's text) or the settled subject's own name. A pane whose read starts AFTER
// the app-ready marker (a hatch's companion read starts when the pane mounts) is its motivating case.
export type Assertion =
  | { kind: "visible"; selector: string; page: number }
  | { kind: "text"; selector: string; expected: string; page: number }
  | { kind: "count"; selector: string; expected: number; page: number }
  | { kind: "url"; expected: string; page: number }
  | { kind: "overflow"; selector: string; page: number }
  | { kind: "focus"; selector: string; page: number }
  | { kind: "named-wait"; selector: string; page: number };
