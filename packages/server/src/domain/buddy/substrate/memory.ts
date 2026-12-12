// domain/buddy/substrate/memory — the buddy's memory as facts (owner ruling): what a finished session teaches the buddy
// about its user and their work, one fact of a closed kind each, ranked by use and dropped once unused.
//
// NEVER READS MODEL PROSE. A fact comes only from a structured-output reply that the payload schema admits
// (`runSideTurn`, D79); a reply it refuses writes nothing. The source is what the user asked and what the buddy
// answered, never a tool result, so text the buddy only read cannot speak as the user.
//
// SECURITY: every fact passes `redactSecretShapes` before it is written, so a key or credential the user pasted into
// a session never reaches a fact, a recall or a backup.

import type { BuddyMemoryKind } from "@orb/contracts/buddy";
import { BUDDY_MEMORY_KINDS, BUDDY_MEMORY_TEXT_MAX } from "@orb/contracts/buddy";
import { SIDE_GEN_POSTURES } from "@orb/contracts/preset";
import type { ResponseFormat } from "@orb/contracts/role-clients";
import { projectJsonSchema } from "@orb/kit/json-schema";
import { redactSecretShapes, SECRET_SHAPE_MARKER } from "@orb/kit/secret-redaction";
import { MS_PER_DAY, MS_PER_MINUTE } from "@orb/kit/time";
import { estimateTokens } from "@orb/kit/tokens";
import { z } from "zod";
import type { BuddyLoopEntry, BuddyStepUsage } from "../contract/loop.ts";
import type { BuddyContext } from "../contract/service.ts";
import type { BuddyConnection } from "./connection.ts";
import { usageOf } from "./connection.ts";
import { postureIntent } from "./preset-intent.ts";
import { runSideTurn } from "./side-turn.ts";

/** How long a session waits after its last build ends before its facts are drawn: past an ordinary pause between a
 *  reply and the user's next message, so the extraction reads a finished piece of work, not one still going. */
const IDLE_MINUTES = 15;
export const BUDDY_MEMORY_IDLE_MS = IDLE_MINUTES * MS_PER_MINUTE;

/** The fewest user messages since the last extraction that are worth a model call. One request and its build says
 *  little about the user that the request itself does not, and a call per one-line session spends the limit for it. */
export const BUDDY_MEMORY_MIN_USER_TURNS = 2;

/** How long a fact may go unrecalled before it drops. Recall marks every fact it shows as used before the window is
 *  read, so time away keeps every fact that still fits the recall share; only a fact recall keeps passing over, or a
 *  pending one its user never kept, ages out. */
const UNUSED_WINDOW_DAYS = 30;
export const BUDDY_MEMORY_UNUSED_WINDOW_MS = UNUSED_WINDOW_DAYS * MS_PER_DAY;

/** The most facts one extraction may return: a session's lasting facts are few, and the cap bounds what one reply
 *  can ask its user to review. */
const BUDDY_MEMORY_FACTS_MAX = 8;

/** The share of the context size the recalled facts may take in a build's companion block. */
export const RECALL_SHARE = 0.1;

/** The share of the context size an extraction's source may take; the oldest lines go first past it. */
const SOURCE_SHARE = 0.5;

const EXTRACTION_SCHEMA_NAME = "buddy_memory_facts";

const LETTER = /\p{L}/u;

const factsPayloadSchema = z
  .object({
    facts: z
      .array(z.object({ kind: z.enum(BUDDY_MEMORY_KINDS), text: z.string().trim().min(1).max(BUDDY_MEMORY_TEXT_MAX) }).strip())
      .max(BUDDY_MEMORY_FACTS_MAX),
  })
  .strip();

/** The structured reply an extraction asks for. The route an extraction goes out on depends on it, so the verb sizes the
 *  source on the route this format and {@link EXTRACTION_PARAMS} select. */
export const EXTRACTION_FORMAT: ResponseFormat = { name: EXTRACTION_SCHEMA_NAME, schema: projectJsonSchema(factsPayloadSchema) };

/** The extraction's own posture: it reads no preset. */
export const EXTRACTION_PARAMS = postureIntent(SIDE_GEN_POSTURES.buddy_memory);

const EXTRACTION_INSTRUCTION = [
  "Read this piece of work between you and your user. List the lasting facts worth remembering in later sessions:",
  "- user: who the user is or what they work on;",
  "- preference: how the user likes things done;",
  "- decision: a choice the user made that later work should keep;",
  "- project: what a plugin or project of theirs is and does.",
  "Write each fact as one short sentence about the user. Leave out anything true only for this session, and never write a key, password, token or other credential.",
  "Answer with an empty list when nothing lasting came up.",
].join("\n");

/** One fact as an extraction returns it, before redaction. */
export interface ExtractedFact {
  readonly kind: BuddyMemoryKind;
  readonly text: string;
}

/** What an extraction's source lines call the familiar. */
export const BUDDY_MEMORY_SPEAKER = "Familiar";

/** The lines an extraction reads: what the user asked and what the buddy answered, in order. */
function sourceLinesOf(record: readonly BuddyLoopEntry[]): readonly string[] {
  return record.flatMap((entry) => {
    if (entry.kind === "user") {
      return [`User: ${entry.text}`];
    }
    return entry.kind === "assistant" && entry.text !== "" ? [`${BUDDY_MEMORY_SPEAKER}: ${entry.text}`] : [];
  });
}

/** How many user messages `record` holds: the measure of a short session. */
export function userTurnsIn(record: readonly BuddyLoopEntry[]): number {
  return record.filter((entry) => entry.kind === "user").length;
}

/** The extraction's source for a context of `size` tokens: the newest lines that fit its share. */
export function extractionSourceOf(record: readonly BuddyLoopEntry[], size: number): string {
  const budget = Math.floor(size * SOURCE_SHARE);
  const kept: string[] = [];
  let used = 0;
  for (const line of sourceLinesOf(record).toReversed()) {
    used += estimateTokens(line);
    if (used > budget) {
      break;
    }
    kept.unshift(line);
  }
  return kept.join("\n");
}

/** A fact with every secret-shaped span replaced, or `null` when nothing but the marker would be left. */
export function redactedFact(fact: ExtractedFact): ExtractedFact | null {
  const text = redactSecretShapes(fact.text).trim();
  return LETTER.test(text.replaceAll(SECRET_SHAPE_MARKER, "")) ? { kind: fact.kind, text } : null;
}

/** What one extraction ran: the usage of every attempt that answered, and its facts, or the error that ended it. A
 *  reply no attempt could validate is a {@link StructuredOutputError}. */
export interface Extraction {
  readonly usage: BuddyStepUsage;
  /** Whether any attempt answered: one refused before it reached the provider reported nothing to count. */
  readonly answered: boolean;
  readonly outcome: { readonly facts: readonly ExtractedFact[] } | { readonly error: unknown };
}

/** One extraction: a structured-output turn on the buddy's connection, with the one bounded retry. It never throws, so
 *  the caller counts what the attempts spent before it acts on how the extraction ended. */
export async function extractFacts(
  ctx: Pick<BuddyContext, "runChatTurn">,
  input: { readonly resolved: BuddyConnection; readonly source: string; readonly signal: AbortSignal },
): Promise<Extraction> {
  let answered = false;
  const answer = await runSideTurn({ traceName: "buddy-memory", payloadSchema: factsPayloadSchema, prompt: input.source }, async (prompt) => {
    const result = await ctx.runChatTurn({
      connection: input.resolved,
      params: EXTRACTION_PARAMS,
      systemPrompt: { static: EXTRACTION_INSTRUCTION, dynamic: "" },
      signal: input.signal,
      history: [{ role: "user", content: [{ type: "text", text: prompt }] }],
      responseFormat: EXTRACTION_FORMAT,
    });
    answered = true;
    return { text: result.reply, usage: usageOf(result) };
  });
  return answer.ok
    ? { usage: answer.usage, answered, outcome: { facts: answer.payload.facts } }
    : { usage: answer.usage, answered, outcome: { error: answer.error } };
}

/** The kept facts recall shows, best first, cut to `budgetTokens`. `ranked` arrives in rank order. */
export function recalledFacts<F extends { readonly text: string }>(ranked: readonly F[], budgetTokens: number): readonly F[] {
  const shown: F[] = [];
  let used = 0;
  for (const fact of ranked) {
    used += estimateTokens(fact.text);
    if (used > budgetTokens) {
      break;
    }
    shown.push(fact);
  }
  return shown;
}
