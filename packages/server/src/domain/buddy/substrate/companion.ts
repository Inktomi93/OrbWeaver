// domain/buddy/substrate/companion — the companion as it reads at one moment (D366), worked out from its stored row.
// The mood decays and the buddy sleeps by time alone, so neither is stored. Every input is a host record; nothing here
// reads model text.

import type {
  BuddyBondTier,
  BuddyEvent,
  BuddyHatchForm,
  BuddyIdleMinutes,
  BuddyMood,
  BuddyPet,
  BuddyPose,
  BuddyStats,
  BuddyTemperament,
} from "@orb/contracts/buddy";
import {
  BUDDY_BOND_TIER_XP,
  BUDDY_BOND_TIERS,
  BUDDY_EVENT_DEFS,
  BUDDY_MOOD_DECAY_MS,
  BUDDY_MOOD_DEFS,
  BUDDY_MOOD_HOLD_MS,
  BUDDY_OWN_PET_PACK,
  BUDDY_OWN_SHEET_POSES,
  BUDDY_PET_DEFAULT,
  BUDDY_TEMPERAMENT_DEFAULT,
  BUDDY_TEMPERAMENT_STATS,
  creaturePose,
} from "@orb/contracts/buddy";
import { MS_PER_MINUTE } from "@orb/kit/time";

/** The companion a first hatch writes from its form, each absent choice at its default. Every mint of a buddy principal
 *  writes one, the restore's included, because the companion verbs treat a buddy without its row as a broken store. */
export function hatchedCompanion(form: Omit<BuddyHatchForm, "connectionId">): {
  readonly name: string | null;
  readonly temperament: BuddyTemperament;
  readonly pet: BuddyPet;
  readonly stats: BuddyStats;
} {
  const temperament = form.temperament ?? BUDDY_TEMPERAMENT_DEFAULT;
  return { name: form.name ?? null, temperament, pet: form.pet ?? BUDDY_PET_DEFAULT, stats: BUDDY_TEMPERAMENT_STATS[temperament] };
}

/** The mood that shows at `now`: the stored one until it decays to `content`. */
export function moodAt(stored: { readonly mood: BuddyMood; readonly moodAt: number | null }, now: number): BuddyMood {
  return stored.moodAt === null || now - stored.moodAt >= BUDDY_MOOD_DECAY_MS ? "content" : stored.mood;
}

/** The mood a host event leaves. A mood of lower priority than the one showing waits out that one's hold. */
export function moodAfter(stored: { readonly mood: BuddyMood; readonly moodAt: number | null }, event: BuddyEvent, now: number): BuddyMood | null {
  const next = BUDDY_EVENT_DEFS[event].mood;
  const showing = moodAt(stored, now);
  const held = stored.moodAt !== null && now - stored.moodAt < BUDDY_MOOD_HOLD_MS;
  return held && BUDDY_MOOD_DEFS[next].priority < BUDDY_MOOD_DEFS[showing].priority ? null : next;
}

/** The bond tier `xp` reaches, and the experience the next tier starts at, or `null` at the top. */
export function bondOf(xp: number): { readonly xp: number; readonly tier: BuddyBondTier; readonly nextTierXp: number | null } {
  const tier = BUDDY_BOND_TIERS.findLast((candidate) => xp >= BUDDY_BOND_TIER_XP[candidate]) ?? "stranger";
  const next = BUDDY_BOND_TIERS[BUDDY_BOND_TIERS.indexOf(tier) + 1];
  return { xp, tier, nextTierXp: next === undefined ? null : BUDDY_BOND_TIER_XP[next] };
}

/** The pet's animation for `pose`: an atlas animation of a bundled pack, or a row of a made-your-own sheet. */
export function animationOf(pet: BuddyPet, pose: BuddyPose): string {
  if (pet.pack === BUDDY_OWN_PET_PACK) {
    return BUDDY_OWN_SHEET_POSES[pose];
  }
  return creaturePose(pet.pack, pet.creature, pose);
}

/** Whether the buddy sleeps at `now`: nothing of it runs, and its user has been away past the shorter of their idle
 *  timer and the admin's ceiling. `never` leaves only the ceiling. */
export function asleepAt(args: {
  readonly running: boolean;
  readonly lastActiveAt: number;
  readonly idleMinutes: BuddyIdleMinutes;
  readonly ceilingMinutes: number;
  readonly now: number;
}): boolean {
  const minutes = args.idleMinutes === "never" ? args.ceilingMinutes : Math.min(args.idleMinutes, args.ceilingMinutes);
  return !args.running && args.now - args.lastActiveAt > minutes * MS_PER_MINUTE;
}

/** How long until the admin's inactivity ceiling passes for a buddy last active at `lastActiveAt`; zero or less when it
 *  has passed. The user's own timer never stops a running build: only the ceiling does. */
export function ceilingDueIn(args: { readonly lastActiveAt: number; readonly ceilingMinutes: number; readonly now: number }): number {
  return args.lastActiveAt + args.ceilingMinutes * MS_PER_MINUTE - args.now;
}

/** The companion block every step of a build sends after the stable system prompt: who the buddy is, and the kept
 *  facts about its user as recall shows them. Written once when the build begins, so a resume sends the same
 *  bytes. */
export function preambleText(
  companion: { readonly name: string | null; readonly temperament: string } | undefined,
  facts: readonly { readonly text: string }[],
): string {
  if (companion === undefined) {
    return "";
  }
  const lines = [companion.name === null ? "You have no name yet." : `Your name is ${companion.name}.`, `Your temperament is ${companion.temperament}.`];
  if (facts.length > 0) {
    lines.push("What you remember about your user and their work:", ...facts.map((fact) => `- ${fact.text}`));
  }
  return lines.join("\n");
}
