// The hatch's reveal across the Den's panes: the content stays on the hatch while the cocoon plays it, so the familiar is
// seen coming out before the hatched Den opens, and the familiar's band in the context pane fades it in once per hatch.
// The two panes are separate shell subtrees, so the reveal is a store rather than a React context. `hatching` holds the
// gate; `hatched` is a reveal that has played this visit. A refused hatch ends the reveal where it began.

import { createGatedStore } from "./create-gated-store.ts";

const HATCH_REVEAL_PHASES = ["sealed", "hatching", "hatched"] as const;
export type HatchRevealPhase = (typeof HATCH_REVEAL_PHASES)[number];

interface HatchRevealState {
  readonly phase: HatchRevealPhase;
  /** The hatch has played and the familiar has not yet faded in. */
  readonly arrival: boolean;
}

const useHatchRevealStore = createGatedStore<HatchRevealState>("den-hatch-reveal", () => ({ phase: "sealed", arrival: false }));

/** Reactive: where the hatch's reveal stands. */
export const useHatchRevealPhase = (): HatchRevealPhase => useHatchRevealStore((s) => s.phase);
/** Reactive: the familiar waits to fade in. */
export const useHatchArrivalPending = (): boolean => useHatchRevealStore((s) => s.arrival);

/** The hatch is sent: the cocoon starts to hatch and holds the gate. */
export function beginHatch(): void {
  useHatchRevealStore.setState({ phase: "hatching" }, false, "den-hatch-reveal/begin");
}

/** The hatch has played to the husk: the gate opens once the server says hatched, and the familiar waits to fade in. */
export function hatchPlayed(): void {
  useHatchRevealStore.setState({ phase: "hatched", arrival: true }, false, "den-hatch-reveal/played");
}

/** The hatch was refused: the cocoon is sealed again. */
export function hatchRefused(): void {
  useHatchRevealStore.setState({ phase: "sealed" }, false, "den-hatch-reveal/refused");
}

/** The familiar's fade-in has started; no later mount plays it again. */
export function hatchArrived(): void {
  useHatchRevealStore.setState({ arrival: false }, false, "den-hatch-reveal/arrived");
}
