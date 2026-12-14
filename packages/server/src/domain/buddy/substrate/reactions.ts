// domain/buddy/substrate/reactions — what the familiar says about a host event (D362): a pool line by default, and a
// line from its own model only for the events where the moment varies enough to be worth a call.
//
// A reaction is raised only by a host event, never by model text. A pool line is picked from the event's own key, so
// the same event always says the same line, with the model off or on.
//
// SECURITY: a model line is the model's output, read only as the structured object the request constrains and cut to
// one capped line with secret shapes removed. The request carries host text alone: the event's description and the
// voice. No line the familiar said before is ever sent to a model.

import type { BuddyEvent, BuddyMood, BuddyPet, BuddyReactionSource, BuddyStats } from "@orb/contracts/buddy";
import { BUDDY_EVENT_DEFS, BUDDY_REACTION_LINE_MAX } from "@orb/contracts/buddy";
import { SIDE_GEN_POSTURES } from "@orb/contracts/preset";
import type { ResponseFormat } from "@orb/contracts/role-clients";
import { ProviderError, StructuredOutputError } from "@orb/inference";
import { projectJsonSchema } from "@orb/kit/json-schema";
import { z } from "zod";
import type { BuddyStepUsage } from "../contract/loop.ts";
import type { BuddyContext } from "../contract/service.ts";
import { dominantStat } from "./companion.ts";
import type { BuddyConnection } from "./connection.ts";
import { usageOf } from "./connection.ts";
import { BUDDY_REACTION_FORMAT_NAME, buddyPackLines } from "./index.ts";
import { postureIntent } from "./preset-intent.ts";
import { AWAY_STORIES, HELD_LINES, REACTION_LINES } from "./reaction-pools.ts";
import { runSideTurn } from "./side-turn.ts";
import { soulLine } from "./soul.ts";

/** How each host event reacts. `bypassesCooldown`: a failure always speaks. `prompt`: the host's description of the
 *  event the familiar's model writes a line about, or `null` where a pool line says all there is to say. Model lines
 *  are kept to a build's end: it is rare, it runs in the background, and what the build was makes each one different. */
export const REACTION_EVENT_DEFS = {
  talk: { bypassesCooldown: false, prompt: null },
  fed: { bypassesCooldown: false, prompt: null },
  "fed-favourite": { bypassesCooldown: false, prompt: null },
  played: { bypassesCooldown: false, prompt: null },
  "build-started": { bypassesCooldown: false, prompt: null },
  landed: { bypassesCooldown: false, prompt: "A build you ran for your user just finished, and it is ready for them to review." },
  failed: { bypassesCooldown: true, prompt: "A build you ran for your user just failed." },
  "limit-warning": { bypassesCooldown: false, prompt: null },
  capped: { bypassesCooldown: false, prompt: null },
  "plugin-approved": { bypassesCooldown: false, prompt: null },
  "memory-kept": { bypassesCooldown: false, prompt: null },
} as const satisfies Record<BuddyEvent, { readonly bypassesCooldown: boolean; readonly prompt: string | null }>;

/** The host's account of an event as the familiar's model hears it: the event's own prompt and, when the caller has one,
 *  the detail that sets this occurrence apart (a build's end reason and its session). `null` where only the pool speaks. */
export function reactionHappened(event: BuddyEvent, detail: string | undefined): string | null {
  const { prompt } = REACTION_EVENT_DEFS[event];
  if (prompt === null) {
    return null;
  }
  return detail === undefined ? prompt : `${prompt} ${detail}`;
}

// An FNV-shaped hash over the key's UTF-16 units, as `packages/kit/src/slug/index.ts` spells it without bitwise
// operators: fixed and seedless, so a key picks the same line on every run and machine.
const FNV_OFFSET_BASIS = 2_166_136_261;
const FNV_PRIME = 16_777_619;
const U32 = 4_294_967_296;
const U16 = 65_536;

// `(value * factor) mod 2^32` on 16-bit halves, so the product never leaves the float-exact range.
function mulMod32(value: number, factor: number): number {
  const high = Math.floor(value / U16);
  const low = value % U16;
  return (((high * factor) % U16) * U16 + low * factor) % U32;
}

function keyHash(key: string): number {
  let hash = FNV_OFFSET_BASIS;
  for (let index = 0; index < key.length; index += 1) {
    hash = mulMod32((hash + key.charCodeAt(index)) % U32, FNV_PRIME);
  }
  return hash;
}

/** The pool a reaction draws from: the event's cell for the strongest stat plus the pet pack's lines for the event, or
 *  the held mood's pool when the event's own mood waits out one that outranks it. */
export function reactionPool(args: {
  readonly event: BuddyEvent;
  readonly mood: BuddyMood;
  readonly stats: BuddyStats;
  readonly pet: BuddyPet;
}): readonly string[] {
  if (args.mood !== BUDDY_EVENT_DEFS[args.event].mood) {
    return HELD_LINES[args.mood];
  }
  return [...REACTION_LINES[args.event][dominantStat(args.stats)], ...buddyPackLines(args.pet)[args.event]];
}

/** The story a return past the idle timer tells: a warm one for the familiar's strongest stat, the same for the same
 *  visit `key`. */
export function awayStory(stats: BuddyStats, key: string): string {
  return poolLine(AWAY_STORIES[dominantStat(stats)], key);
}

/** The pool line for the event `key` names: the same key always picks the same line. */
export function poolLine(pool: readonly string[], key: string): string {
  const line = pool[keyHash(key) % pool.length];
  if (line === undefined) {
    // Every pool is a non-empty table entry, so an empty one is a broken table.
    throw new Error("a reaction pool has no lines");
  }
  return line;
}

const reactionSchema = z.strictObject({
  line: z
    .string()
    .min(1)
    .describe(`One short sentence, at most ${String(BUDDY_REACTION_LINE_MAX)} characters, in first person, that you say out loud about what just happened.`),
});

const REACTION_FORMAT: ResponseFormat = { name: BUDDY_REACTION_FORMAT_NAME, schema: projectJsonSchema(reactionSchema) };

const REACTION_PROMPT =
  "You are a small familiar that lives beside your user in a roleplay and worldbuilding app and builds plugins with them. " +
  "Something just happened. React to it in one short spoken line, in your own voice. No quotes, no markdown, no stage directions.";

/** One reaction line as the bubble may carry it, for a line a model wrote and for one a backup file holds. A model marks
 *  an action in asterisks, as a roleplay reply does; the bubble shows plain text, so the marks go. A pool line keeps its
 *  own, which the pool wrote on purpose. The rest is the soul's own cleaning, which can leave nothing. */
export function reactionLine(text: string, source: BuddyReactionSource): string {
  return soulLine(source === "model" ? text.replaceAll("*", "") : text, BUDDY_REACTION_LINE_MAX);
}

/** What a reaction request spent across its attempts, and the cleaned line, or `undefined` when the pool line stays. */
export interface ReactionAnswer {
  readonly usage: BuddyStepUsage;
  readonly line: string | undefined;
}

/** Ask the familiar's model for its line about a host event: a structured-output turn with the one bounded retry. A
 *  provider failure or a reply no attempt validates answers no line; any other error is a fault and throws. */
export async function askReactionLine(
  ctx: Pick<BuddyContext, "runChatTurn">,
  input: { readonly resolved: BuddyConnection; readonly voice: string; readonly happened: string; readonly signal: AbortSignal },
): Promise<ReactionAnswer> {
  const answer = await runSideTurn({ traceName: "buddy-reaction", payloadSchema: reactionSchema, prompt: input.happened }, async (prompt) => {
    const result = await ctx.runChatTurn({
      connection: input.resolved,
      params: postureIntent(SIDE_GEN_POSTURES.buddy_reaction),
      systemPrompt: { static: REACTION_PROMPT, dynamic: input.voice },
      signal: input.signal,
      history: [{ role: "user", content: [{ type: "text", text: prompt }] }],
      responseFormat: REACTION_FORMAT,
    });
    return { text: result.reply, usage: usageOf(result) };
  });
  if (!answer.ok) {
    if (answer.error instanceof StructuredOutputError || answer.error instanceof ProviderError) {
      return { usage: answer.usage, line: undefined };
    }
    throw answer.error;
  }
  const line = reactionLine(answer.payload.line, "model");
  return { usage: answer.usage, line: line === "" ? undefined : line };
}
