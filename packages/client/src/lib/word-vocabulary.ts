// The one vocabulary for the effect scale and for what a connection does with a phrase. Every surface that names an
// effect or a route reads it here, so the library, the context pane and the preset deck can never say two things.
//
// - The scale has four words, left to right: Ban is one point (`isBanEffect`), a different mechanism from any push
//   down, so the word changes at that step; 0 is legal and reads "No effect".
// - A route is never called a ban unless it bans: a push-down cut once and retried is "written less".

import type { WordListPresetUse, WordListUse, WordRoute, WordStatus, WordStatusReason } from "@orb/contracts/word-lists";
import { isBanEffect, WORD_EFFECT_BAN, WORD_EFFECT_MAX } from "@orb/contracts/word-lists";

// The scale's four words.
const WORD_SCALE_STEPS = ["ban", "push", "none", "boost"] as const;
export type WordScaleStep = (typeof WORD_SCALE_STEPS)[number];

/** Each scale step's word. */
export const WORD_SCALE_WORDS = {
  ban: "Ban",
  push: "Push down",
  none: "No effect",
  boost: "Boost",
} as const satisfies Record<WordScaleStep, string>;

const PUSH_DOWN_MARK = -50;

/** The slider's named stops, each at the value its word first applies to. */
export const WORD_SCALE_MARKS = [
  { value: WORD_EFFECT_BAN, label: WORD_SCALE_WORDS.ban },
  { value: PUSH_DOWN_MARK, label: WORD_SCALE_WORDS.push },
  { value: 0, label: WORD_SCALE_WORDS.none },
  { value: WORD_EFFECT_MAX, label: WORD_SCALE_WORDS.boost },
] as const;

export function wordScaleStep(effect: number): WordScaleStep {
  if (isBanEffect(effect)) {
    return "ban";
  }
  if (effect < 0) {
    return "push";
  }
  return effect === 0 ? "none" : "boost";
}

/** An effect in the scale's words: "Ban", "Push down 40", "No effect" or "Boost 30". */
export function wordEffectText(effect: number): string {
  const step = wordScaleStep(effect);
  const label = WORD_SCALE_WORDS[step];
  return step === "push" || step === "boost" ? `${label} ${String(Math.abs(effect))}` : label;
}

interface RouteWords {
  /** The route's short count noun: "182 never written". */
  readonly count: string;
  /** The route's sentence for one phrase. */
  readonly line: string;
}

/** What each route does with a phrase. Total over the routes, so a new route fails `tsc` until it has words. */
export const WORD_ROUTE_WORDS = {
  "native-ban": { count: "never written", line: "Never written. Orbweaver cuts the reply before it and asks again." },
  "native-push": { count: "written less", line: "Written less. Orbweaver cuts it once and asks again with it pushed down." },
  proxy: { count: "handled by your antislop proxy", line: "Your antislop proxy handles it." },
  "server-ban": { count: "banned by your server", line: "Your server bans it." },
  bias: { count: "weighted by your server", line: "Your server makes it more or less likely, as Word bias." },
  unused: { count: "not used", line: "Not used." },
} as const satisfies Record<WordRoute, RouteWords>;

/** The stated limit of Orbweaver's own cut on a turn that offers tools: it runs, and a reply it cuts goes on as text. */
export const NATIVE_CUT_TOOLS_LINE =
  "In a chat with tools on, Orbweaver still cuts listed phrases. A reply it cuts goes on as text, so the model can call a tool only before the cut.";

/** The routes that are Orbweaver's own cut. */
export function isNativeCut(route: WordRoute): boolean {
  return route === "native-ban" || route === "native-push";
}

// Why a phrase is not used. Total over the reasons, so a new one fails `tsc` until it has words.
const WORD_REASON_WORDS = {
  metered: "this connection is a hosted service, and lists run only on your own server",
  "not-taken": "this model takes neither word bias nor banned phrases",
  "no-ban": "this server takes no banned phrases",
  "no-bias": "this server takes no word bias",
  "one-token-only": "this server bans a phrase only when it is one token",
  "spaced-form": "this server bans only the phrase's start-of-line form, so it would still be written mid-sentence",
  "not-tokenized": "this server's tokenizer didn't answer",
} as const satisfies Record<WordStatusReason, string>;

/** One phrase's status as one sentence: the route's line, with the reason when it is not used. */
export function wordStatusLine(status: WordStatus): string {
  if (status.route === "unused" && status.reason !== null) {
    const reason = WORD_REASON_WORDS[status.reason];
    return `Not used: ${reason}.`;
  }
  return WORD_ROUTE_WORDS[status.route].line;
}

/** A count of phrases with its noun in number: "1 phrase", "3 phrases". */
export function phraseCount(n: number): string {
  return `${String(n)} phrase${n === 1 ? "" : "s"}`;
}

/** A count of unused phrases with the reason they share: "37 not used: this server's tokenizer didn't answer." */
export function wordUnusedLine(count: number, reason: WordStatusReason): string {
  return `${String(count)} ${WORD_ROUTE_WORDS.unused.count}: ${WORD_REASON_WORDS[reason]}.`;
}

/** How a preset names a list, in the deck's own words. */
const USE_WORDS = { attached: "attached", slop: "slop list" } as const satisfies Record<WordListUse, string>;

/** A preset's name with how it uses the list: "Story – attached, slop list". A dash, not parentheses, so a name that holds
 *  its own reads once; a run of them joins with {@link PRESET_USES_JOIN}. */
export function presetUseText(use: WordListPresetUse): string {
  return `${use.name} – ${use.uses.map((one) => USE_WORDS[one]).join(", ")}`;
}

/** The separator between {@link presetUseText} items, which hold commas of their own. */
export const PRESET_USES_JOIN = "; ";
