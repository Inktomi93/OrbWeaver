// The faults a frame document, its mint or its handle can raise, by class (D375). A recognised fault is contained at
// the frame: the frame draws its own error state for it. An error no predicate here recognises is a defect in our own
// code and goes to the surface's error boundary, never into this union.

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

/** The surfaces a frame document draws on, which a fault's log names. */
const FRAME_KINDS = ["card", "reply", "plugin"] as const;
export type FrameKind = (typeof FRAME_KINDS)[number];

// The log record of one contained fault: its class and the frame it stopped, never the document's bytes.
class FrameFaultReport extends Error {
  override readonly name = "FrameFaultReport";
}

/** Log a contained fault once, at the site that decided it, with its class and frame kind (D375). */
export function reportFrameFault(kind: FrameKind, fault: FrameFault, cause?: unknown): void {
  const report = new FrameFaultReport(`${kind} frame fault: ${fault}`, cause === undefined ? undefined : { cause });
  // Thrown from its own microtask, so it reaches the page's global error handler and the error ring without unwinding
  // the caller: `reportError` would do the same, but this module also compiles in the node world, which has no DOM lib.
  queueMicrotask(() => {
    throw report;
  });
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
