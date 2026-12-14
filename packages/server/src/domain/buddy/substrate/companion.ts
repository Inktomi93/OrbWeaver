// domain/buddy/substrate/companion — the companion as it reads at one moment (D366), worked out from its stored row.
// The mood decays and the buddy sleeps by time alone, so neither is stored. Every input is a host record, save the name
// and the personality line a soul at hatch may write, which arrive here already cut to one capped line.

import type {
  BuddyBondTier,
  BuddyEvent,
  BuddyHatchForm,
  BuddyIdleMinutes,
  BuddyMood,
  BuddyPet,
  BuddyPose,
  BuddyStat,
  BuddyStats,
  BuddyTemperament,
} from "@orb/contracts/buddy";
import {
  BUDDY_BOND_TIER_XP,
  BUDDY_BOND_TIERS,
  BUDDY_EVENT_DEFS,
  BUDDY_MOOD_DEFS,
  BUDDY_OWN_PET_PACK,
  BUDDY_OWN_SHEET_POSES,
  BUDDY_PET_DEFAULT,
  BUDDY_STATS,
  BUDDY_TEMPERAMENT_DEFAULT,
  BUDDY_TEMPERAMENT_STATS,
} from "@orb/contracts/buddy";
import { MS_PER_MINUTE } from "@orb/kit/time";
import type { BuddyProposalAnswer, BuddyProposalAnswerRow } from "../contract/workspace.ts";
import { BUDDY_MOOD_DECAY_MS, BUDDY_MOOD_HOLD_MS, creaturePose } from "./index.ts";

// The canned soul: the personality a buddy holds when no model wrote one. It is stored like a model's, so the voice reads
// both the same way.
const CANNED_PERSONALITY: Readonly<Record<BuddyTemperament, string>> = {
  steady: "Unhurried and dependable, it likes a plan it can follow to the end.",
  curious: "Endlessly nosy, it would rather ask one more question than guess.",
  warm: "Gentle and glad of company, it cheers on every small win.",
  playful: "Light on its feet, it turns a chore into a game when it can.",
  studious: "Patient and exact, it reads the whole page before it answers.",
};

/** The companion a first hatch writes from its form, each absent choice at its default and the canned soul for its
 *  temperament. Every mint of a buddy principal writes one, the restore's included, because the companion verbs treat
 *  a buddy without its row as a broken store. */
export function hatchedCompanion(form: Pick<BuddyHatchForm, "name" | "temperament" | "pet">): {
  readonly name: string | null;
  readonly personality: string;
  readonly temperament: BuddyTemperament;
  readonly pet: BuddyPet;
  readonly stats: BuddyStats;
} {
  const temperament = form.temperament ?? BUDDY_TEMPERAMENT_DEFAULT;
  return {
    name: form.name ?? null,
    personality: CANNED_PERSONALITY[temperament],
    temperament,
    pet: form.pet ?? BUDDY_PET_DEFAULT,
    stats: BUDDY_TEMPERAMENT_STATS[temperament],
  };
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
  return creaturePose(pet.creature, pose);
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

// THE VOICE (owner ruling): temperament, bond, mood and stats change only how the buddy talks, never what it may do. The
// block is host-written from typed companion fields plus the two capped strings the buddy authored at hatch, its name and
// its personality line.

const TEMPERAMENT_VOICE: Readonly<Record<BuddyTemperament, string>> = {
  steady: "You speak calmly and plainly, in an even tone.",
  curious: "You speak with curiosity: you ask what the user is after and wonder aloud how things work.",
  warm: "You speak kindly and encouragingly.",
  playful: "You speak lightly, with a playful edge.",
  studious: "You speak carefully and precisely, and you explain your reasoning.",
};

const BOND_VOICE: Readonly<Record<BuddyBondTier, string>> = {
  stranger: "You have only just met your user, so you are polite and a little formal.",
  acquaintance: "You know your user a little, so you are friendly but not yet familiar.",
  friend: "Your user is a friend, so you are relaxed and familiar.",
  bestie: "Your user is your closest friend, so you are at ease and in-jokes are welcome.",
};

const MOOD_VOICE: Readonly<Record<BuddyMood, string>> = {
  content: "Right now you feel content.",
  working: "Right now you feel focused on the work.",
  curious: "Right now you feel curious.",
  excited: "Right now you feel excited.",
  playful: "Right now you feel playful.",
  proud: "Right now you feel proud of recent work.",
  queasy: "Right now you feel a little queasy after something went wrong.",
  grumpy: "Right now you feel a little grumpy.",
  anxious: "Right now you feel anxious.",
};

// How strongly one stat colours the voice.
const VOICE_BANDS = ["faint", "clear", "strong"] as const;
type VoiceBand = (typeof VOICE_BANDS)[number];
// The least value of each band above `faint`. A hatch's leading stats start at `strong`.
const VOICE_BAND_FLOOR = { clear: 3, strong: 5 } as const;

const STAT_VOICE: Readonly<Record<BuddyStat, Readonly<Record<VoiceBand, string>>>> = {
  lore: {
    faint: "You seldom reference stories or lore.",
    clear: "You sometimes reference stories and lore.",
    strong: "You love to reference stories and lore.",
  },
  wit: { faint: "You rarely joke.", clear: "You joke now and then.", strong: "You joke often." },
  warmth: { faint: "You keep your warmth reserved.", clear: "You are warm when it fits.", strong: "You are openly warm." },
  mischief: { faint: "You rarely tease.", clear: "You tease a little now and then.", strong: "You like to tease." },
  focus: { faint: "You let yourself ramble a little.", clear: "You stay mostly on point.", strong: "You keep your replies terse and on point." },
};

// The form the strongest stat gives the buddy. It shapes the voice only: no form is an evolution, and none gates anything.
const ARCHETYPE: Readonly<Record<BuddyStat, { readonly title: string; readonly blurb: string }>> = {
  lore: { title: "Scholar", blurb: "you collect stories and like to know where things come from" },
  wit: { title: "Wit", blurb: "you look for the joke and the clever turn of phrase" },
  warmth: { title: "Warden", blurb: "you look after your user and the things you build together" },
  mischief: { title: "Trickster", blurb: "you poke at rules to see what gives" },
  focus: { title: "Sage", blurb: "you think before you speak and say only what matters" },
};

/** The strongest stat; a tie goes to the stat listed first in `BUDDY_STATS`, so the form never flips between equals. It
 *  picks the voice's form and the reaction pool's flavour. */
export function dominantStat(stats: BuddyStats): BuddyStat {
  return BUDDY_STATS.reduce((best, stat) => (stats[stat] > stats[best] ? stat : best));
}

/** The companion fields the voice reads. */
export interface CompanionVoice {
  readonly name: string | null;
  /** The soul's personality line; `null` only on a row written before souls, which reads its temperament's canned one. */
  readonly personality: string | null;
  readonly temperament: BuddyTemperament;
  readonly bond: BuddyBondTier;
  readonly mood: BuddyMood;
  readonly stats: BuddyStats;
}

/** The voice of a stored companion at `now`: its mood as it shows then, and the tier its experience reaches. */
export function companionVoice(
  row: {
    readonly name: string | null;
    readonly personality: string | null;
    readonly temperament: BuddyTemperament;
    readonly stats: BuddyStats;
    readonly bondXp: number;
    readonly mood: BuddyMood;
    readonly moodAt: number | null;
  },
  now: number,
): CompanionVoice {
  return {
    name: row.name,
    personality: row.personality,
    temperament: row.temperament,
    bond: bondOf(row.bondXp).tier,
    mood: moodAt(row, now),
    stats: row.stats,
  };
}

function bandOf(value: number): VoiceBand {
  if (value >= VOICE_BAND_FLOOR.strong) {
    return "strong";
  }
  return value >= VOICE_BAND_FLOOR.clear ? "clear" : "faint";
}

/** The personality line a buddy holds: its soul's, or its temperament's canned one for a row written before souls. The
 *  voice and the companion read both take it from here, so the user reads the line the buddy speaks by. */
export function personalityLine(companion: Pick<CompanionVoice, "personality" | "temperament">): string {
  return companion.personality ?? CANNED_PERSONALITY[companion.temperament];
}

/** The label the voice block opens with, which keeps the traits in how the buddy talks: a model asked what it is like
 *  otherwise recites the block back. */
export const VOICE_SHOW_NOT_TELL = "How you talk: these lines shape your style only; show them, never recite them.";

/** The voice block's name line. */
export const voiceNameLine = (name: string | null): string => (name === null ? "You have no name yet." : `Your name is ${name}.`);
/** The voice block's personality line, for the soul's text or a temperament's canned one. */
export const voicePersonalityLine = (personality: string): string => `Your personality: ${personality}`;
/** How the voice block's form line opens; the form's title and blurb follow. */
export const VOICE_FORM_OPENING = "Your form is the ";

/** The voice block: one line per field, so a change to one field changes only its line. A stat also moves the form
 *  line when it changes which stat is strongest. */
export function voiceText(voice: CompanionVoice): string {
  const form = ARCHETYPE[dominantStat(voice.stats)];
  return [
    VOICE_SHOW_NOT_TELL,
    voiceNameLine(voice.name),
    voicePersonalityLine(personalityLine(voice)),
    TEMPERAMENT_VOICE[voice.temperament],
    `${VOICE_FORM_OPENING}${form.title}: ${form.blurb}.`,
    BOND_VOICE[voice.bond],
    MOOD_VOICE[voice.mood],
    ...BUDDY_STATS.map((stat) => STAT_VOICE[stat][bandOf(voice.stats[stat])]),
    "Your voice shapes only how you talk, never what you may do.",
  ].join("\n");
}

/** The label of the turn context's answers: what the user did with the buddy's proposal files since its last build. */
export const PROPOSAL_ANSWERS_LABEL = "What your user did with your proposals since your last turn; do not propose a turned-down change again unless they ask:";

const ANSWER_WORD: Readonly<Record<BuddyProposalAnswer, string>> = { applied: "applied", "turned-down": "turned down" };

/** One answered proposal file as the turn context names it. */
export const proposalAnswerLine = (answer: BuddyProposalAnswer, path: string): string => `- ${ANSWER_WORD[answer]}: ${path}`;

/** The companion block every step of a build sends after the stable system prompt: the buddy's voice, the kept facts
 *  about its user as recall shows them, and how the user answered its proposals since its last build, read from the
 *  answers' own snapshots. Written once when the build begins, so a resume sends the same bytes. */
export function preambleText(
  voice: CompanionVoice | undefined,
  facts: readonly { readonly text: string }[],
  answers: readonly BuddyProposalAnswerRow[],
): string {
  if (voice === undefined) {
    return "";
  }
  const lines = [voiceText(voice)];
  if (facts.length > 0) {
    // Recall serves only the facts the user kept, so the label's consent holds.
    lines.push("Recalled facts about your user, kept with their consent; use them, never recite them.", ...facts.map((fact) => `- ${fact.text}`));
  }
  const answered = answers.flatMap(({ answer, paths }) => paths.map((path) => proposalAnswerLine(answer, path)));
  if (answered.length > 0) {
    lines.push(PROPOSAL_ANSWERS_LABEL, ...answered);
  }
  return lines.join("\n");
}
