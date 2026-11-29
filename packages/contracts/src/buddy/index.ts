// @orb/contracts/buddy — the buddy companion's closed vocabularies and its wire views (D362). The companion is
// structured data the host keeps: a temperament picked at the hatch, five stats and a bond grown by host events, and
// a mood worked out when it is read. Nothing here comes from model text. Growth is flavor and never an unlock.

import type { BuddyBranchId } from "@orb/kit/ids";
import { MS_PER_HOUR, MS_PER_MINUTE } from "@orb/kit/time";
import { z } from "zod";

/** The temperament the hatch form offers. It seeds the starting stats and never changes. */
export const BUDDY_TEMPERAMENTS = ["steady", "curious", "warm", "playful", "studious"] as const;
export type BuddyTemperament = (typeof BUDDY_TEMPERAMENTS)[number];

/** The temperament a hatch with no choice takes. */
export const BUDDY_TEMPERAMENT_DEFAULT: BuddyTemperament = "steady";

/** The stats a buddy grows by what it and its user do together. */
export const BUDDY_STATS = ["lore", "wit", "warmth", "mischief", "focus"] as const;
export type BuddyStat = (typeof BUDDY_STATS)[number];
export type BuddyStats = Readonly<Record<BuddyStat, number>>;

/** A stat never grows past this. */
export const BUDDY_STAT_MAX = 100;

/** The longest name the hatch form takes. */
export const BUDDY_NAME_MAX = 40;

/** The sprite sheet's animation rows (the `codex-pet-v1` atlas contract), one per state. */
export const BUDDY_SPRITE_ROWS = ["idle", "running-right", "running-left", "waving", "jumping", "failed", "waiting", "running", "review"] as const;
export type BuddySpriteRow = (typeof BUDDY_SPRITE_ROWS)[number];

/** The moods a host event can set. `content` is where every mood settles. */
export const BUDDY_MOODS = ["content", "working", "curious", "excited", "playful", "proud", "queasy", "grumpy", "anxious"] as const;
export type BuddyMood = (typeof BUDDY_MOODS)[number];

/** Each mood's priority (a lower one waits out a higher one's hold) and the sprite row it shows. */
export const BUDDY_MOOD_DEFS = {
  content: { priority: 1, row: "idle" },
  working: { priority: 2, row: "running" },
  curious: { priority: 2, row: "waiting" },
  grumpy: { priority: 2, row: "review" },
  excited: { priority: 3, row: "jumping" },
  playful: { priority: 3, row: "running-right" },
  proud: { priority: 4, row: "waving" },
  queasy: { priority: 4, row: "failed" },
  anxious: { priority: 5, row: "failed" },
} as const satisfies Record<BuddyMood, { readonly priority: number; readonly row: BuddySpriteRow }>;

const MOOD_HOLD_MINUTES = 2;
const MOOD_DECAY_MINUTES = 15;
/** A new mood of lower priority waits this long after the last one landed. */
export const BUDDY_MOOD_HOLD_MS = MOOD_HOLD_MINUTES * MS_PER_MINUTE;
/** With no new host event for this long, a mood settles to `content`. */
export const BUDDY_MOOD_DECAY_MS = MOOD_DECAY_MINUTES * MS_PER_MINUTE;
/** With no host event and no visit for this long, and no build running, the buddy is asleep. Asleep has no sprite
 *  row of its own, so it shows the idle row. */
export const BUDDY_ASLEEP_AFTER_MS = MS_PER_HOUR;

/** The bond tiers and the experience each starts at, in order. */
export const BUDDY_BOND_TIERS = ["stranger", "acquaintance", "friend", "bestie"] as const;
export type BuddyBondTier = (typeof BUDDY_BOND_TIERS)[number];
const ACQUAINTANCE_XP = 10;
const FRIEND_XP = 50;
const BESTIE_XP = 200;
export const BUDDY_BOND_TIER_XP = { stranger: 0, acquaintance: ACQUAINTANCE_XP, friend: FRIEND_XP, bestie: BESTIE_XP } as const satisfies Record<
  BuddyBondTier,
  number
>;

/** The form's stage, from the sum of the stats: stage 1 at the first total, stage 2 at the second. */
const STAGE_ONE_TOTAL = 200;
const STAGE_TWO_TOTAL = 350;
export const BUDDY_FORM_STAGE_TOTALS = [STAGE_ONE_TOTAL, STAGE_TWO_TOTAL] as const;

/** How a build ended, as the companion remembers it: the loop's own ends, a thrown build and a cancel. */
export const BUDDY_BUILD_OUTCOMES = ["replied", "step-limit", "capped", "failed-checks", "failed", "cancelled"] as const;
export type BuddyBuildOutcome = (typeof BUDDY_BUILD_OUTCOMES)[number];

/** The hatch form's choices; both are optional, and they apply at the first hatch only. */
export const buddyHatchFormSchema = z.strictObject({
  name: z.string().trim().min(1).max(BUDDY_NAME_MAX).optional(),
  temperament: z.enum(BUDDY_TEMPERAMENTS).optional(),
});
export type BuddyHatchForm = z.infer<typeof buddyHatchFormSchema>;

/** The companion as the pane shows it, worked out from the stored state when it is read. */
export interface BuddyCompanionView {
  readonly name: string | null;
  readonly temperament: BuddyTemperament;
  readonly mood: BuddyMood;
  readonly row: BuddySpriteRow;
  readonly asleep: boolean;
  readonly stats: BuddyStats;
  readonly bond: { readonly xp: number; readonly tier: BuddyBondTier; readonly nextTierXp: number | null };
  /** The form follows the strongest stat; its stage follows the total. */
  readonly form: { readonly stat: BuddyStat; readonly stage: number };
  /** Whether the user lets the buddy remember their work together. */
  readonly memoryOn: boolean;
}

const statsSchema = z.strictObject({
  lore: z.int(),
  wit: z.int(),
  warmth: z.int(),
  mischief: z.int(),
  focus: z.int(),
}) satisfies z.ZodType<BuddyStats>;

export const buddyCompanionViewSchema = z.strictObject({
  name: z.string().nullable(),
  temperament: z.enum(BUDDY_TEMPERAMENTS),
  mood: z.enum(BUDDY_MOODS),
  row: z.enum(BUDDY_SPRITE_ROWS),
  asleep: z.boolean(),
  stats: statsSchema,
  bond: z.strictObject({ xp: z.int(), tier: z.enum(BUDDY_BOND_TIERS), nextTierXp: z.int().nullable() }),
  form: z.strictObject({ stat: z.enum(BUDDY_STATS), stage: z.int() }),
  memoryOn: z.boolean(),
}) satisfies z.ZodType<BuddyCompanionView>;

/** What happened while the user was away: the builds that ended since their last visit and the proposals waiting. */
export interface BuddyGreeting {
  /** Milliseconds since the last visit, or `null` on the first one. */
  readonly awayMs: number | null;
  readonly endedSince: readonly { readonly sessionId: BuddyBranchId; readonly outcome: BuddyBuildOutcome; readonly endedAt: number }[];
  readonly proposalsWaiting: number;
}

/** One memory as its user sees it. A pending one waits for the user's keep and is never recalled. */
export interface BuddyMemoryView {
  readonly sessionId: BuddyBranchId;
  readonly tier: number;
  readonly blockIdx: number;
  readonly text: string;
  readonly kept: boolean;
  readonly createdAt: number;
}
