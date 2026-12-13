import { RPG_SNAPSHOT_KIND } from "@orb/contracts/rpg";

/** The snapshot kinds a checkpoint may pin: only its own bookmark copy, never a beat. */
export const RPG_CHECKPOINT_SNAPSHOT_KINDS = [RPG_SNAPSHOT_KIND.bookmark] as const;
