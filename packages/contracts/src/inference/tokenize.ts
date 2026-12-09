// What a connection's server tokenizes a word or phrase into: the ids a word-keyed logit bias rides as, and the
// pieces the logit-bias editor shows beside the word. A word the server could not tokenize carries why.

import type { TokenCountMechanism } from "@orb/kit/tokens";
import { z } from "zod";

/** The most words one editor read may ask about; the editor sends one bias list at a time. */
export const TOKENIZE_WORDS_MAX = 64;

/** The longest word or phrase one lookup takes; a bias phrase is a few tokens, never a passage. */
export const TOKENIZE_WORD_CHARS_MAX = 64;

const wordTokensSchema = z.discriminatedUnion("ok", [
  z.strictObject({ ok: z.literal(true), word: z.string(), ids: z.array(z.int().nonnegative()), pieces: z.array(z.string()).optional() }),
  z.strictObject({ ok: z.literal(false), word: z.string(), reason: z.string() }),
]);
export type WordTokens = z.infer<typeof wordTokensSchema>;

/** One editor read: whether the connection's server has a tokenize endpoint at all (the editor offers word
 *  entries only where it does), and each asked word's tokens. An empty word list asks only the first. */
export const tokenizeResultSchema = z.strictObject({ available: z.boolean(), words: z.array(wordTokensSchema) });
export type TokenizeResult = z.infer<typeof tokenizeResultSchema>;

/** A logit-bias key that names a token id rather than a word. */
export const TOKEN_ID_KEY = /^\d+$/u;

/** Why a route cannot measure its tokens, each a fact the route states or lacks. */
export const UNMEASURED_CAUSES = ["no-tokenize-endpoint", "no-server-url"] as const;
export type UnmeasuredCause = (typeof UNMEASURED_CAUSES)[number];

/** One route's passage counter: the mechanism its counts take, so a guess never reads as a measurement, and a count of
 *  one passage. `Signal` is a type parameter because this package cannot name `AbortSignal`. */
export interface PassageCounter<Signal> {
  readonly mechanism: TokenCountMechanism;
  readonly count: (text: string, signal: Signal) => Promise<{ readonly tokens: number }>;
}
