// The flag table itself: one handler per flag (Record dispatch), driven by parseSnapArgs (ops/parse.ts)
// in argv order. Split out of ops/flags.ts
// — the table is the single biggest seam in that file.
//
// WHAT IS **NOT** HERE ANY MORE: the twenty-five ARM flags (--text/--map/--eval/--contrast/--cascade/
// --expect-*/--no-shot/--crop/--requests/--lighthouse/…). Each now rides its own `ArmDef.flags` row
// (contract/arms.ts) beside the code that reads it, and `armFlagHandlers()` spreads them in below — the
// same one-family-per-module shape the stage and session families already use, except that for an arm the
// argv class, the help row and the RESULT pair are derived from the SAME row, so they cannot drift apart.

import { MS_PER_SECOND } from "@orb/kit/time";
import { mergeAppearancePatches } from "../../floor/appearance/appearance.ts";
import { applyAppearanceFlag, FULL_MOTION_PATCH, loadAppearancePreset, parseAppearancePatch } from "../../floor/appearance/appearance-flags.ts";
import { applyThemeFlag, parseThemeFlag } from "../../floor/appearance/theme.ts";
import { DEFAULT_BASE } from "../../floor/browser/browser.ts";
import { DEFAULT_VIEWPORT, MOBILE_DEVICE, WIDE_VIEWPORT } from "../../floor/browser/browser-environment.ts";
import { refuseDirectInvocation } from "../../floor/cli/entrypoint.ts";
import { parseViewport, splitFirstEq, splitLastEq, splitSelectorEq } from "../../floor/instrument/argv.ts";
import { applyPanelPresetFlag, loadPanelPreset } from "../../floor/instrument/panel-flags.ts";
import { processEnvValue } from "../../floor/process/process-env.ts";
import { STEP_MEDIA } from "../contract/actions.ts";
import { VISION_DEFICIENCIES } from "../contract/load-emulation.ts";
import type { Args } from "../contract/types.ts";
import { privateText } from "../lib/private-values.ts";
import { parseShotScale } from "../lib/shot-scale.ts";
import { NO_TEXT_SIZE } from "../lib/text-size.ts";
import { NO_CPU_THROTTLE, parseNetworkProfile } from "../lib/throttle.ts";
import { armFlagHandlers } from "./arms/registry.ts";
import { parseDiagnosticQuery } from "./diagnostics.ts";
import { SESSION_FLAG_HANDLERS } from "./flags-session.ts";
import { STAGE_FLAG_HANDLERS } from "./flags-stage.ts";
import { pushNav, pushStep } from "./flags-support.ts";

refuseDirectInvocation(import.meta.url, "pnpm snap <route>");

/** `x,y` as viewport CSS px, both finite and at least 0; null for any other spelling. */
function parsePoint(raw: string): { readonly x: number; readonly y: number } | null {
  const parts = raw.split(",");
  const [x, y] = parts.map((part) => (part.trim() === "" ? Number.NaN : Number(part)));
  if (parts.length !== 2 || x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0) {
    return null;
  }
  return { x, y };
}

/** A finite scroll or drag distance in px; null for an empty or non-numeric spelling. */
function parseDelta(raw: string): number | null {
  const value = raw.trim() === "" ? Number.NaN : Number(raw);
  return Number.isFinite(value) ? value : null;
}

// One handler per flag (Record dispatch, house style). Module-private (matches ops/flags.ts pre-split).
type FlagHandler = (args: Args, rest: string[], page: number) => void;

export const FLAG_HANDLERS: Record<string, FlagHandler> = {
  "--help": (a) => {
    a.help = true;
  },
  "--materialize-devtools-assets": (a) => {
    a.materializeDevToolsAssets = true;
  },
  "-h": (a) => {
    a.help = true;
  },
  "--scenario": (a, rest) => {
    a.scenario = rest.shift() ?? null;
  },
  "--matrix": (a) => {
    a.matrix = true;
  },
  "--json": (a) => {
    a.json = true;
  },
  "--scenario-summary": (a) => {
    a.summary = true;
  },
  "--no-failure-evidence": (a) => {
    a.failureEvidence = false;
  },
  "--strict-console": (a) => {
    a.strictConsole = true;
  },
  "--diagnostics": (a, rest) => {
    const parsed = parseDiagnosticQuery(rest.shift() ?? "");
    a.diagnostics = parsed.query;
    a.errors.push(...parsed.errors);
  },
  "--checkpoint": (a) => {
    a.checkpoint = true;
  },
  "--include-hidden": (a) => {
    a.includeHidden = true;
  },
  "--vnc": (a) => {
    a.vnc = true;
  },
  "--wait": (a, rest) => {
    a.waitSelector = rest.shift() ?? null;
  },
  "--stream-settle": (a, rest) => {
    a.sseSeconds = Number(rest.shift() ?? "0");
  },
  "--base": (a, rest) => {
    a.base = rest.shift() ?? DEFAULT_BASE;
  },
  "--debug-token": (a, rest) => {
    a.debugToken = privateText(rest.shift() ?? "");
  },
  // The value is a variable NAME, so the credential is never an argument: not in argv, the process table or a log.
  "--base-credentials-env": (a, rest) => {
    a.baseCredentials = privateText(processEnvValue(rest.shift() ?? "") ?? "");
  },
  "--click": (a, rest, page) => {
    pushStep(a, { kind: "click", selector: rest.shift() ?? "", page });
  },
  // A REAL TOUCH TAP, refused at parse time without a touch-capable context. `--click` under
  // `--mobile` is still a MOUSE dispatch, so it opens hover-only affordances a finger never can; this is
  // the only verb that answers "what does this control do to a thumb".
  "--tap": (a, rest, page) => {
    pushStep(a, { kind: "tap", selector: rest.shift() ?? "", page });
  },
  "--swipe": (a, rest, page) => {
    const { head, tail } = splitLastEq(rest.shift() ?? "");
    const dy = Number(tail);
    if (head === "" || tail === "" || !Number.isFinite(dy)) {
      a.errors.push(`--swipe expects selector=dy (CSS px; positive scrolls down), got ${JSON.stringify(`${head}=${tail}`)}`);
      return;
    }
    pushStep(a, { kind: "swipe", selector: head, dy, page });
  },
  "--swipe-x": (a, rest, page) => {
    const { head, tail } = splitLastEq(rest.shift() ?? "");
    const dx = Number(tail);
    if (head === "" || tail === "" || !Number.isFinite(dx)) {
      a.errors.push(`--swipe-x expects selector=dx (CSS px; positive drags the finger left), got ${JSON.stringify(`${head}=${tail}`)}`);
      return;
    }
    pushStep(a, { kind: "swipe-x", selector: head, dx, page });
  },
  "--long-press": (a, rest, page) => {
    const { head, tail } = splitLastEq(rest.shift() ?? "");
    const ms = Number(tail);
    if (head === "" || tail === "" || !Number.isInteger(ms) || ms < 1) {
      a.errors.push(`--long-press expects selector=ms (whole milliseconds held, at least 1), got ${JSON.stringify(`${head}=${tail}`)}`);
      return;
    }
    pushStep(a, { kind: "long-press", selector: head, ms, page });
  },
  "--tap-at": (a, rest, page) => {
    const raw = rest.shift() ?? "";
    const point = parsePoint(raw);
    if (point === null) {
      a.errors.push(`--tap-at expects x,y (viewport CSS px, both at least 0), got ${JSON.stringify(raw)}`);
      return;
    }
    pushStep(a, { kind: "tap-at", ...point, page });
  },
  // `--wheel` hovers its selector first, and a hover scrolls the target and its scrollers into view; this one
  // wheels over a point and scrolls nothing before the wheel.
  "--wheel-at": (a, rest, page) => {
    const raw = rest.shift() ?? "";
    const { head, tail } = splitLastEq(raw);
    const point = parsePoint(head);
    const dy = parseDelta(tail);
    if (point === null || dy === null) {
      a.errors.push(`--wheel-at expects x,y=dy (viewport CSS px for the point, both at least 0; a finite dy in px), got ${JSON.stringify(raw)}`);
      return;
    }
    pushStep(a, { kind: "wheel-at", ...point, dy, page });
  },
  "--swipe-at": (a, rest, page) => {
    const raw = rest.shift() ?? "";
    const { head, tail } = splitLastEq(raw);
    const point = parsePoint(head);
    const [dxText = "", dyText = "", ...extra] = tail.split(",");
    const dx = parseDelta(dxText);
    const dy = parseDelta(dyText);
    if (point === null || dx === null || dy === null || extra.length > 0) {
      a.errors.push(
        `--swipe-at expects x,y=dx,dy (viewport CSS px for the point, both at least 0; finite dx and dy in px, positive scrolls right and down), got ${JSON.stringify(raw)}`,
      );
      return;
    }
    pushStep(a, { kind: "swipe-at", ...point, dx, dy, page });
  },
  "--media": (a, rest, page) => {
    const raw = rest.shift() ?? "";
    const media = STEP_MEDIA.find((candidate) => candidate === raw);
    if (media === undefined) {
      a.errors.push(`--media expects ${STEP_MEDIA.join(" | ")}, got ${JSON.stringify(raw)}`);
      return;
    }
    pushStep(a, { kind: "media", media, page });
  },
  "--resize": (a, rest, page) => {
    const raw = rest.shift() ?? "";
    const size = parseViewport(raw);
    if (size === null) {
      a.errors.push(`--resize expects positive WxH, got ${JSON.stringify(raw)}`);
      return;
    }
    pushStep(a, { kind: "resize", ...size, page });
  },
  "--soft-keyboard": (a, rest, page) => {
    const raw = rest.shift() ?? "";
    const height = Number(raw);
    if (raw === "" || !Number.isInteger(height) || height < 0) {
      a.errors.push(`--soft-keyboard expects a keyboard height in whole CSS px (0 closes it), got ${JSON.stringify(raw)}`);
      return;
    }
    pushStep(a, { kind: "soft-keyboard", height, page });
  },
  // In-page el.click() — bypasses Playwright's actionability checks for
  // stubborn targets (icon divs under overlay stacks).
  "--dom-click": (a, rest, page) => {
    pushStep(a, { kind: "jsclick", selector: rest.shift() ?? "", page });
  },
  // Hover the target's position then FORCE-click — for hover-revealed controls
  // (group-hover kebabs/toolbars stay actionability-invisible) and Radix
  // triggers that want real pointer events but fail visibility checks.
  "--force-click": (a, rest, page) => {
    pushStep(a, { kind: "press", selector: rest.shift() ?? "", page });
  },
  "--hover": (a, rest, page) => {
    pushStep(a, { kind: "hover", selector: rest.shift() ?? "", page });
  },
  // FIRST '=' splits (localStorage keys never contain '='; JSON values often do).
  "--local-storage": (a, rest) => {
    const seed = splitFirstEq(rest.shift() ?? "");
    if (seed !== null) {
      a.localStorage.push({ key: seed.head, value: privateText(seed.tail) });
    }
  },
  // --fill "selector=value" — the first TOP-LEVEL '=' splits (the value is a JS literal that
  // routinely contains '=' itself, e.g. `--fill 'input=const a = 1;'`; the selector is the invariant
  // prefix). Bracket-aware since #816: an attribute selector carries its own '=' and used to be cut
  // in half here (`[data-testid=x]=v` filled `[data-testid`), which made the flag unusable for the
  // one selector shape this app labels its inputs with.
  "--fill": (a, rest, page) => {
    const s = splitSelectorEq(rest.shift() ?? "") ?? { head: "", tail: "" };
    pushStep(a, { kind: "fill", selector: s.head, value: privateText(s.tail), page });
  },
  // --fill-env "selector=ENV_NAME": the same step, with its text read from the environment, so a private value is
  // typed without ever being an argument. Parsed in the daemon on a session call: it reads the env the session booted with.
  "--fill-env": (a, rest, page) => {
    const s = splitSelectorEq(rest.shift() ?? "") ?? { head: "", tail: "" };
    pushStep(a, { kind: "fill", selector: s.head, value: privateText(processEnvValue(s.tail) ?? ""), page });
  },
  // TWO forms, picked by whether the value carries an '=':
  //   --key "selector=KeyName"  focus the selector, THEN press — pairs with --fill to COMMIT a search
  //                             box (`--fill 'input=q' --key 'input=Enter'`).
  //   --key Tab                 BARE key to the page keyboard, no focus change — the only form that can
  //                             WALK focus (the pair form re-focuses its selector before every press, so
  //                             five of them land five times on the same neighbour, never a walk).
  "--key": (a, rest, page) => {
    const raw = rest.shift() ?? "";
    if (!raw.includes("=")) {
      pushStep(a, { kind: "keyboard", key: raw, page });
      return;
    }
    const s = splitLastEq(raw);
    pushStep(a, { kind: "key", selector: s.head, key: s.tail === "" ? "Enter" : s.tail, page });
  },
  // A POST-STEP wait (vs the page-load `--wait`): waits for the selector to become rendered at
  // this point in the step sequence. Use Playwright's explicit `text=phrase` selector for rendered
  // text; a bare phrase remains a CSS selector, so matching prose cannot falsely satisfy a missing
  // control. Text waiters must not accept a pre-existing hidden node: that was the databank "Fetch
  // and add" timeout class, where an attached placeholder was not yet the stable result a user could read.
  // That CSS-not-text reading is right but was INVISIBLE at the call site — a bare phrase timed out for
  // 10s and read as "the text is not rendered" (#550). It is now refused at parse time by
  // SELECTOR_VALUE_FLAGS + lib/selector-shape.ts, which names the `text=` spelling instead.
  "--wait-for": (a, rest, page) => {
    pushStep(a, { kind: "waitfor", selector: rest.shift() ?? "", page });
  },
  // --upload <selector>=<path[,path...]> (#651): LAST '=' splits (--key convention; --fill diverges,
  // see above — its value is a literal that commonly contains '='); boundary +
  // existence + real-input resolution happen at DRIVE time (floor/browser/upload.ts) — parse stays side-effect free.
  "--upload": (a, rest, page) => {
    const s = splitLastEq(rest.shift() ?? "");
    const paths = s.tail
      .split(",")
      .map((p) => p.trim())
      .filter((p) => p !== "");
    pushStep(a, { kind: "upload", selector: s.head, paths, page });
  },
  // A genuine DataTransfer file drop — deliberately not an alias for the chooser-backed --upload arm.
  "--drop-files": (a, rest, page) => {
    const s = splitLastEq(rest.shift() ?? "");
    const paths = s.tail
      .split(",")
      .map((p) => p.trim())
      .filter((p) => p !== "");
    pushStep(a, { kind: "drop-files", selector: s.head, paths, page });
  },
  // ── SPA navigation (dev nav bridge __orb.nav) — queued INLINE with the steps, argv order ──
  "--goto": (a, rest, page) => {
    pushNav(a, { kind: "goto", target: rest.shift() ?? "", page });
  },
  "--open-chat": (a, rest, page) => {
    pushNav(a, { kind: "open-chat", target: rest.shift() ?? "", page });
  },
  "--open-character": (a, rest, page) => {
    pushNav(a, { kind: "open-character", target: rest.shift() ?? "", page });
  },
  "--context-tab": (a, rest, page) => {
    pushNav(a, { kind: "context-tab", target: rest.shift() ?? "", page });
  },
  "--panel": (a, rest, page) => {
    pushNav(a, { kind: "panel", target: rest.shift() ?? "", page });
  },
  // `--panels <preset>` expands into the SAME panel navs at ITS argv position and on THIS page tab,
  // so a preset is composition over the flag above, never a second mechanism (floor/instrument/panel-flags.ts).
  "--panels": (a, rest, page) => {
    applyPanelPresetFlag(loadPanelPreset(rest.shift() ?? ""), a.errors, (action) => {
      pushNav(a, { kind: action.method, target: action.target, page });
    });
  },
  "--pages": (a, rest) => {
    a.pages = Math.max(1, Number(rest.shift() ?? "1") || 1);
  },
  "--contexts": (a, rest) => {
    a.contexts = Math.max(1, Number(rest.shift() ?? "1") || 1);
  },
  "--as": (a, rest) => {
    a.as = rest.shift() ?? null;
  },
  "--fixture-server": (a, rest) => {
    a.fixtureServer = rest.shift() ?? null;
  },
  "--fixture-base": (a, rest) => {
    a.fixtureBase = rest.shift() ?? null;
  },
  // Render a local HTML file (a committed mock) instead of a dev-stack route — same instruments over file://.
  "--file": (a, rest) => {
    a.file = rest.shift() ?? null;
  },
  "--watch": (a, rest) => {
    a.watchMs = Math.max(0, Number(rest.shift() ?? "0") || 0);
  },
  "--every": (a, rest) => {
    // Floored at 1 so a STATED cadence can never collide with the unstated-0 sentinel.
    a.watchEveryMs = Math.max(1, Number(rest.shift() ?? "0") || MS_PER_SECOND);
  },
  "--dark": (a) => {
    a.colorScheme = "dark";
  },
  "--light": (a) => {
    a.colorScheme = "light";
  },
  // THE OS MEDIA QUERY. Its app-setting twin is --full-motion/--appearance below — different gates.
  "--reduced-motion": (a) => {
    a.reducedMotion = true;
  },
  // ── APPEARANCE SHIM (the app's own settings, not the OS media query) ──
  "--appearance": (a, rest) => {
    applyAppearanceFlag(a, parseAppearancePatch(rest.shift() ?? ""));
  },
  "--appearance-preset": (a, rest) => {
    applyAppearanceFlag(a, loadAppearancePreset(rest.shift() ?? ""));
  },
  "--full-motion": (a) => {
    a.appearance = mergeAppearancePatches(a.appearance, FULL_MOTION_PATCH);
  },
  // THE ACTIVE THEME — the settings SELECTION, a different axis from --dark/--light (the OS color scheme).
  "--theme": (a, rest) => {
    applyThemeFlag(a, parseThemeFlag(rest.shift() ?? ""));
  },
  "--cold-start": (a) => {
    a.coldStart = true;
  },
  "--idle": (a) => {
    a.idle = true;
  },
  // The css default is DELIBERATE (image-token cost — lib/shot-scale.ts states why); this is its opt-in
  // escape hatch. A bad value keeps the default here and is REFUSED by ops/parse.ts, so a run never
  // silently renders at a density its argv did not ask for.
  "--scale": (a, rest) => {
    a.scale = parseShotScale(rest.shift() ?? "") ?? a.scale;
  },
  "--probe": (a) => {
    a.probe = true;
  },
  "--visitor": (a) => {
    a.visitor = true;
  },
  "--baseline": (a) => {
    a.baseline = true;
  },
  "--diff": (a) => {
    a.diff = true;
  },
  "--out": (a, rest) => {
    a.out = rest.shift() ?? null;
  },
  // A VIEWPORT OVERRIDE IS A SIZE, NOT A DEVICE. `--viewport` used to null the device, on a
  // "these are mutually exclusive slots" rule — so `--mobile --viewport 320x740` silently measured a
  // DESKTOP at 320 (measured on this tree: `matchMedia("(pointer: coarse)")` false, DPR 1, X11 UA), and a
  // lane reading "320 coarse" got chrome numbers ~40px short of the touch floor. The mirror was just as
  // silent: `--viewport 320x740 --mobile` kept the device and DROPPED the 320 (the run reported the
  // iPhone's own 430). Now the two compose — `--mobile` names the device, `--viewport` names the size,
  // and the descriptor's touch/DPR/UA/isMobile survive the override in either argv order.
  // `--wide`/`--desktop` are DEVICE PRESETS ("be a desktop at this size"), so they still clear both.
  "--wide": (a) => {
    a.viewport = WIDE_VIEWPORT;
    a.viewportExplicit = false;
    a.device = null;
  },
  "--viewport": (a, rest) => {
    const parsed = parseViewport(rest.shift() ?? "");
    a.viewport = parsed ?? a.viewport;
    a.viewportExplicit = parsed !== null || a.viewportExplicit;
  },
  // Full mobile emulation (touch + mobile UA + DPR), not just a narrow viewport — the app's
  // progressive-disclosure law renders hover-revealed controls ALWAYS-VISIBLE at pointer:coarse, and the
  // rail flips to a bottom tab bar; a bare narrow viewport would miss both.
  "--mobile": (a) => {
    a.device = MOBILE_DEVICE;
  },
  // Explicit alias for the default desktop viewport — lets a script pair --mobile/--desktop symmetrically.
  "--desktop": (a) => {
    a.viewport = DEFAULT_VIEWPORT;
    a.viewportExplicit = false;
    a.device = null;
  },
  // CDP load emulation (#826). Both are applied to EVERY page before it navigates, so boot itself is
  // measured under the arm; both are refused at parse time on a bad value (an ignored throttle flag
  // would report a load arm that never ran). The rate is validated in ops/parse.ts.
  "--cpu-throttle": (a, rest) => {
    a.cpuThrottle = Number(rest.shift() ?? NO_CPU_THROTTLE);
  },
  "--network": (a, rest) => {
    a.network = parseNetworkProfile(rest.shift() ?? "");
  },
  // A non-number or a size at or below zero is refused by lib/flag-values.ts, so a text size that no-ops is never a receipt.
  "--text-size": (a, rest) => {
    a.textSize = Number(rest.shift() ?? NO_TEXT_SIZE);
  },
  "--vision": (a, rest) => {
    const type = rest.shift();
    const known = VISION_DEFICIENCIES.find((candidate) => candidate === type);
    if (known === undefined) {
      a.errors.push(`--vision expects ${VISION_DEFICIENCIES.join(" | ")}, got ${JSON.stringify(type ?? "")}`);
      return;
    }
    a.vision = known;
  },
  // The isolated-stage family lives in its own module (ops/flags-stage.ts) — seven flags about the same
  // subsystem.
  ...STAGE_FLAG_HANDLERS,
  // The stateful-session family (ops/flags-session.ts) — the same one-family-per-module shape.
  ...SESSION_FLAG_HANDLERS,
  // EVERY ARM'S FLAGS, derived from the registry (contract/arms.ts). A new arm reaches the CLI through
  // its own file alone: this spread, ops/flags-classes.ts's scanner classes, ops/parse.ts's defaults and
  // contract/help.ts's operator block all read the same rows.
  ...armFlagHandlers(),
};
