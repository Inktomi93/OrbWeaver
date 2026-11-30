// The hatch form's own drawing: the sheet the user drew and whether it is the pet they pick. Two states, so a user can
// draw and still hatch with a creature.

import type { BuddyPet } from "@orb/contracts/buddy";
import { useState } from "react";

export type DrawnPet = Extract<BuddyPet, { readonly pack: "own" }>;

export interface OwnPetPick {
  readonly drawn: DrawnPet | null;
  readonly draw: (pet: DrawnPet) => void;
  readonly wears: boolean;
  readonly wear: (wears: boolean) => void;
  /** The drawing as the hatch form's pet: `null` unless the user picked it. */
  readonly pick: DrawnPet | null;
}

/** `current`: the drawing the buddy already wears, which starts as the pick. */
export function useOwnPetPick(current: DrawnPet | null = null): OwnPetPick {
  const [drawn, draw] = useState<DrawnPet | null>(current);
  const [wears, wear] = useState(current !== null);
  return { drawn, draw, wears, wear, pick: wears ? drawn : null };
}
