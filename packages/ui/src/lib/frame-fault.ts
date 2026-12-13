// The faults a frame document, its mint or its handle can raise, by class, and the degrades a frame survives (D375).
// A recognised fault is contained at the frame: the frame draws its own error state for it. An error no predicate here
// recognises is a defect in our own code and goes to the surface's error boundary, never into this union.
//
// Two classes are raised as errors and read by the predicates below. The rest are decided where the page reads the
// evidence, as a typed value: a mint's answer (`FrameMintFault`), a frame's own report (`FrameFloorFault` from
// `SandboxFrame.onFloor`, a lost handle from its second miss notice), and the carry budget.
//
// Logging is the client's: this package cannot log, so each decided fault and degrade reaches the client as a value.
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

/** The faults a routed card frame can reach from its mint, its handle and its own report. A card and a styled reply
 *  both mint one. */
export type RoutedFrameFault = FrameMintFault | FrameFloorFault | Extract<FrameFault, "handle-lost">;

/** The surfaces a frame document draws on. */
const FRAME_KINDS = ["card", "reply", "plugin"] as const;
export type FrameKind = (typeof FRAME_KINDS)[number];

/**
 * The faults each surface can reach. A card has no document build and no carry; a plugin surface mints and draws
 * routed only, with ungated focus and no stand-in, so only its mint can fail. A reply reaches every class, so a new
 * member of {@link FRAME_FAULTS} lands on it.
 */
export interface FrameFaultsBySurface {
  readonly card: RoutedFrameFault;
  readonly reply: FrameFault;
  readonly plugin: FrameMintFault;
}

/** The faults a reader can clear by asking again: the network dropped the mint, or the handle expired before load. */
export const RETRYABLE_FRAME_FAULTS: ReadonlySet<FrameFault> = new Set<FrameFault>(["mint-unreachable", "handle-lost"]);

/** What a frame survives and draws without: a stylesheet the browser refused to read, or a selector it could not parse. */
const FRAME_DEGRADES = ["stylesheet-unreadable", "selector-unparsed"] as const;
export type FrameDegrade = (typeof FRAME_DEGRADES)[number];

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
