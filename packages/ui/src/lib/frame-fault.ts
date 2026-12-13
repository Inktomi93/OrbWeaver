// The faults a frame document, its mint or its handle can raise, by class, and the degrades a frame survives (D375).
// A recognised fault is contained at the frame: the frame draws its own error state for it. An error no predicate here
// recognises is a defect in our own code and goes to the surface's error boundary, never into this union.
//
// Two classes are raised as errors and read by the predicates below. The rest are decided where the page reads the
// evidence, as a typed value: a mint's answer (`FrameMintFault`), a frame's own report (`FrameFloorFault` from
// `SandboxFrame.onFloor`, a lost handle from its second miss notice), and the carry budget.
//
// This module is its own door (`@orb/ui/frame-fault`) because the client's data hooks compile in the node world too.

import { isFetchFailure } from "@orb/kit/fetch-failure";

/** Every class of frame fault the page recognises, in the order D375 lists them. */
export const FRAME_FAULTS = [
  "mint-refused",
  "mint-unreachable",
  "renderer-unavailable",
  "handle-lost",
  "scripts-stopped",
  "no-height",
  "carry-over-limit",
] as const;
export type FrameFault = (typeof FRAME_FAULTS)[number];

/** The faults a routed frame reports itself when it falls to its floor (`SandboxFrame.onFloor`). */
export type FrameFloorFault = Extract<FrameFault, "scripts-stopped" | "no-height">;

/** The faults a frame's mint answers with: the server refused it or answered with no mint, or the network dropped it. */
export type FrameMintFault = Extract<FrameFault, "mint-refused" | "mint-unreachable">;

/** What a frame survives and draws without: a stylesheet the browser refused to read, or a selector it could not parse. */
const FRAME_DEGRADES = ["stylesheet-unreadable", "selector-unparsed"] as const;
export type FrameDegrade = (typeof FRAME_DEGRADES)[number];

/** The surfaces a frame document draws on, which a fault's log names. */
const FRAME_KINDS = ["card", "reply", "plugin"] as const;
export type FrameKind = (typeof FRAME_KINDS)[number];

// The log record of one contained fault or degrade: its class and the frame, never the document's bytes.
class FrameFaultReport extends Error {
  override readonly name = "FrameFaultReport";
}

// Thrown from its own microtask, so it reaches the page's global error handler and the error ring without unwinding
// the caller: `reportError` would do the same, but this module also compiles in the node world, which has no DOM lib.
function log(report: FrameFaultReport): void {
  queueMicrotask(() => {
    throw report;
  });
}

/** Log a contained fault once, at the site that decided it, with its class and frame kind (D375). */
export function reportFrameFault(kind: FrameKind, fault: FrameFault, cause?: unknown): void {
  log(new FrameFaultReport(`${kind} frame fault: ${fault}`, cause === undefined ? undefined : { cause }));
}

// A degrade repeats on every build of every frame that reads the same stylesheet, so each class is logged once a page.
const loggedDegrades = new Set<FrameDegrade>();

/** Log a degrade a frame survives by its class, once a page (D375). */
export function reportFrameDegrade(degrade: FrameDegrade, cause: unknown): void {
  if (loggedDegrades.has(degrade)) {
    return;
  }
  loggedDegrades.add(degrade);
  log(new FrameFaultReport(`frame degrade: ${degrade}`, { cause }));
}

/** The renderer module a frame document is built with failed to load. */
export class FrameRendererUnavailableError extends Error {
  override readonly name = "FrameRendererUnavailableError";
}

/** Whether a frame document's build failed because its renderer module did not load. */
export function isFrameRendererUnavailable(error: unknown): error is FrameRendererUnavailableError {
  return error instanceof FrameRendererUnavailableError;
}

/** Whether a frame mint's request never reached the server: the network dropped it, or its signal ended it. */
export function isFrameMintUnreachable(error: unknown): boolean {
  return isFetchFailure(error);
}
