// The hatch's reveal: the Den stays on the hatch preview while the cocoon plays its hatch, so the familiar is seen coming
// out before the hatched Den opens. `hatching` holds the gate; `hatched` is a reveal that has played this visit. The
// perch fades the familiar in once per hatch (`arrival`, ended by `arrived`), however often the perch remounts. A refused
// hatch ends the reveal where it began.

import { createContext, use } from "react";

const HATCH_REVEAL_PHASES = ["sealed", "hatching", "hatched"] as const;
export type HatchRevealPhase = (typeof HATCH_REVEAL_PHASES)[number];

export interface HatchReveal {
  readonly phase: HatchRevealPhase;
  /** The hatch has played and the familiar has not yet faded in. */
  readonly arrival: boolean;
  /** The familiar's fade-in has started; no later mount plays it again. */
  readonly arrived: () => void;
  /** The hatch is sent: the cocoon starts to hatch and holds the gate. */
  readonly begin: () => void;
  /** The hatch has played to the husk: the gate opens once the server says hatched. */
  readonly played: () => void;
  /** The hatch was refused: the cocoon is sealed again. */
  readonly refused: () => void;
}

const SEALED: HatchReveal = {
  phase: "sealed",
  arrival: false,
  arrived: () => undefined,
  begin: () => undefined,
  played: () => undefined,
  refused: () => undefined,
};

export const HatchRevealContext = createContext<HatchReveal>(SEALED);
HatchRevealContext.displayName = "HatchRevealContext";

export function useHatchReveal(): HatchReveal {
  return use(HatchRevealContext);
}
