// The hatch's choices, held until the hatch sends them: the look (a surprise, or the user's own drawing), the name, the
// temperament, the pack pet, the soul switch and the grants. The surprise's creature and temperament are picked once per
// mount, so what the Den previews and what the hatch sends are one pick. A drawing is the pet only under Draw my own, so
// picking a pack pet or switching back to Surprise me restores the surprise rather than sending a picture the user stopped
// looking at.

import type { BuddyHatchForm, BuddyTemperament } from "@orb/contracts/buddy";
import { BUDDY_PET_DEFAULT, BUDDY_PET_PACKS, BUDDY_TEMPERAMENT_DEFAULT, BUDDY_TEMPERAMENTS } from "@orb/contracts/buddy";
import { useState } from "react";
import type { GrantSet } from "../components/den-grants.tsx";
import { HATCH_GRANTS_DEFAULT } from "../lib/den-model.ts";
import type { OwnPetPick } from "./use-own-pet-pick.ts";
import { useOwnPetPick } from "./use-own-pet-pick.ts";

const PACK = BUDDY_PET_PACKS[BUDDY_PET_DEFAULT.pack];
const CREATURE_IDS = Object.keys(PACK.creatures);

// A random pick from a list, with a fallback so an emptied list still hatches.
function pickOne<T>(items: readonly T[], fallback: T): T {
  return items[Math.floor(Math.random() * items.length)] ?? fallback;
}

function surpriseHatch(): { readonly creature: string; readonly temperament: BuddyTemperament } {
  return {
    creature: pickOne(CREATURE_IDS, BUDDY_PET_DEFAULT.creature),
    temperament: pickOne(BUDDY_TEMPERAMENTS, BUDDY_TEMPERAMENT_DEFAULT),
  };
}

/** How the familiar's look is chosen: a surprise, or a sheet the user draws on their Image generation model. */
export const HATCH_LOOKS = ["surprise", "drawn"] as const;
export type HatchLook = (typeof HATCH_LOOKS)[number];

export interface HatchForm {
  readonly look: HatchLook;
  readonly setLook: (look: HatchLook) => void;
  readonly name: string;
  readonly setName: (name: string) => void;
  readonly temperament: BuddyTemperament | null;
  readonly setTemperament: (temperament: BuddyTemperament) => void;
  readonly creature: string | null;
  readonly setCreature: (creature: string) => void;
  readonly own: OwnPetPick;
  readonly soul: boolean;
  readonly setSoul: (soul: boolean) => void;
  readonly grants: GrantSet;
  readonly setGrants: (grants: GrantSet) => void;
  /** The surprise's creature and temperament, fixed once per mount. */
  readonly surprise: { readonly creature: string; readonly temperament: BuddyTemperament };
  /** The drawing the hatch would wear, and what the habitat may show: `null` unless the look is the user's own. */
  readonly drawn: OwnPetPick["pick"];
  /** What the hatch sends, short of the model it is born with. */
  readonly value: Omit<BuddyHatchForm, "connectionId">;
}

export function useHatchForm(): HatchForm {
  const [look, setLook] = useState<HatchLook>("surprise");
  const [surprise] = useState(surpriseHatch);
  const [name, setName] = useState("");
  const [temperament, setTemperament] = useState<BuddyTemperament | null>(null);
  const [creature, setPickedCreature] = useState<string | null>(null);
  const own = useOwnPetPick();
  const [soul, setSoul] = useState(true);
  const [grants, setGrants] = useState<GrantSet>(new Set(HATCH_GRANTS_DEFAULT));
  const drawn = look === "drawn" ? own.pick : null;
  // Picking a pack pet is not the drawing: the look follows the pick back to the surprise, so the pick is the pet the
  // hatch sends instead of a drawing it would outrank.
  const setCreature = (next: string): void => {
    setPickedCreature(next);
    setLook("surprise");
  };
  const value: Omit<BuddyHatchForm, "connectionId"> = {
    grants: [...grants],
    ...(name.trim() === "" ? {} : { name: name.trim() }),
    temperament: temperament ?? surprise.temperament,
    pet: drawn ?? { pack: BUDDY_PET_DEFAULT.pack, creature: creature ?? surprise.creature },
    ...(soul ? { soul: true } : {}),
  };
  return { look, setLook, name, setName, temperament, setTemperament, creature, setCreature, own, soul, setSoul, grants, setGrants, surprise, drawn, value };
}
