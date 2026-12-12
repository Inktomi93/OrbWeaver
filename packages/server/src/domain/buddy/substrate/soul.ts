// domain/buddy/substrate/soul — the soul a first hatch may ask the buddy's own model for: a name and one personality line,
// seeded by its temperament and stats so the soul matches them, never by its pet. It feeds the voice and nothing else.
//
// SECURITY: the reply is the model's output, so it is read only as the structured object the request constrains, and
// each string is cut to one line, scrubbed of secret shapes and capped before anything stores it. A reply no attempt
// validates, or a provider that fails, answers no soul and the canned one the hatch already wrote stays. Any other
// error is the fault the caller rethrows — after charging what every attempt spent.

import type { BuddyStats, BuddyTemperament } from "@orb/contracts/buddy";
import { BUDDY_NAME_MAX, BUDDY_PERSONALITY_MAX, BUDDY_STATS } from "@orb/contracts/buddy";
import { SIDE_GEN_POSTURES } from "@orb/contracts/preset";
import type { ResponseFormat } from "@orb/contracts/role-clients";
import { ProviderError, StructuredOutputError } from "@orb/inference";
import { projectJsonSchema } from "@orb/kit/json-schema";
import { redactSecretShapes } from "@orb/kit/secret-redaction";
import { z } from "zod";
import type { BuddyStepUsage } from "../contract/loop.ts";
import type { BuddyContext } from "../contract/service.ts";
import type { BuddyConnection } from "./connection.ts";
import { usageOf } from "./connection.ts";
import { postureIntent } from "./preset-intent.ts";
import { runSideTurn } from "./side-turn.ts";

/** A soul as the voice reads it: a name, and one personality line. */
export interface BuddySoul {
  readonly name: string;
  readonly personality: string;
}

const soulSchema = z.strictObject({
  name: z.string().min(1).describe("A short, memorable name: one or two words."),
  personality: z
    .string()
    .min(1)
    .describe(
      `One or two sentences of personality, at most ${String(BUDDY_PERSONALITY_MAX)} characters, that match the temperament and the strongest and weakest stats.`,
    ),
});

const SOUL_FORMAT: ResponseFormat = { name: "buddy_soul", schema: projectJsonSchema(soulSchema) };

const SOUL_PROMPT =
  "You invent the soul of a small companion that lives in a roleplay and worldbuilding app and builds plugins with its user. " +
  "Given its temperament and its stats, give it a short memorable name and a personality that matches them. Warm, a little odd, never corporate.";

/** What a soul request tells the model: the companion's temperament and stats, never its pet, so a drawn pet gets the
 *  same soul as a bundled one. */
export function soulRequest(companion: { readonly temperament: BuddyTemperament; readonly stats: BuddyStats }): string {
  const stats = BUDDY_STATS.map((stat) => `${stat} ${String(companion.stats[stat])}`).join(", ");
  return `Temperament: ${companion.temperament}. Stats: ${stats}.`;
}

// A sentence's last mark, where a line past its cap may end: a mark a space follows.
const SENTENCE_END = /[.!?](?= )/gu;

// The longest start of `line` within `max` that ends a sentence, else one that ends a word, else the bare cut. The
// line arrives trimmed with its spaces collapsed, so a cut before a space leaves nothing to trim.
function fitted(line: string, max: number): string {
  if (line.length <= max) {
    return line;
  }
  // One character past the cap, so a sentence or a word that ends exactly at the cap is seen to end there.
  const head = line.slice(0, max + 1);
  const sentenceEnd = [...head.matchAll(SENTENCE_END)].at(-1)?.index;
  if (sentenceEnd !== undefined) {
    return line.slice(0, sentenceEnd + 1);
  }
  const space = head.lastIndexOf(" ");
  return line.slice(0, space === -1 ? max : space);
}

/** One line of model text as the voice may carry it: every control character, the line breaks included, becomes a
 *  space, so the text cannot open a line of its own in the voice block. Secret shapes go before the cap, so the cap
 *  never splits one into a readable prefix. A line past the cap ends at its last whole sentence, else its last whole
 *  word. A restored soul passes it again, as a backup file is not trusted. */
export function soulLine(text: string, max: number): string {
  const flat = text.replaceAll(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ");
  return fitted(redactSecretShapes(flat).replaceAll(/\s+/gu, " ").trim(), max);
}

/** What a soul request spent and how it ended: the cleaned soul (or `undefined`, so the canned soul stays), or the
 *  fault that ended it. A provider failure or a reply no attempt validates is an answer with no soul; every other
 *  error is a fault, and `usage` carries what the attempts spent either way so the caller charges before it rethrows. */
export type SoulAnswer =
  | { readonly ok: true; readonly soul: BuddySoul | undefined; readonly usage: BuddyStepUsage }
  | { readonly ok: false; readonly fault: unknown; readonly usage: BuddyStepUsage };

/** Ask the buddy's model for its soul: a structured-output turn with the one bounded retry. A provider failure or a
 *  reply no attempt validates answers no soul; any other error comes back as the fault. */
export async function askSoul(
  ctx: Pick<BuddyContext, "runChatTurn">,
  input: {
    readonly resolved: BuddyConnection;
    readonly companion: { readonly temperament: BuddyTemperament; readonly stats: BuddyStats };
    readonly signal: AbortSignal;
  },
): Promise<SoulAnswer> {
  const answer = await runSideTurn({ traceName: "buddy-soul", payloadSchema: soulSchema, prompt: soulRequest(input.companion) }, async (prompt) => {
    const result = await ctx.runChatTurn({
      connection: input.resolved,
      params: postureIntent(SIDE_GEN_POSTURES.buddy_soul),
      systemPrompt: { static: SOUL_PROMPT, dynamic: "" },
      signal: input.signal,
      history: [{ role: "user", content: [{ type: "text", text: prompt }] }],
      responseFormat: SOUL_FORMAT,
    });
    return { text: result.reply, usage: usageOf(result) };
  });
  if (!answer.ok) {
    if (answer.error instanceof StructuredOutputError || answer.error instanceof ProviderError) {
      return { ok: true, soul: undefined, usage: answer.usage };
    }
    return { ok: false, fault: answer.error, usage: answer.usage };
  }
  const name = soulLine(answer.payload.name, BUDDY_NAME_MAX);
  const personality = soulLine(answer.payload.personality, BUDDY_PERSONALITY_MAX);
  return { ok: true, soul: name === "" || personality === "" ? undefined : { name, personality }, usage: answer.usage };
}
