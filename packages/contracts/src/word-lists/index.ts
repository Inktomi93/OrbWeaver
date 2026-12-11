// The Word lists library (D358): named lists of phrases, each list with one effect on the logit-bias scale, from
// boost through push down to ban. A preset attaches lists by name, keeps a few inline extras, and points its slop list at
// a library list (`params.wordLists`, `params.wordExtras` and `params.slopList` in `packages/contracts/src/preset/index.ts`).
// Users enter words only; inference routes each entry to the connection's own mechanism, and the status read names it.

import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";

/** The effect scale every server's `logit_bias` also uses: a positive value boosts, a negative one pushes down. */
export const WORD_EFFECT_MIN = -100;
export const WORD_EFFECT_MAX = 100;
/** The bottom of the scale is a ban: the phrase is never kept where it can be cut. */
export const WORD_EFFECT_BAN = WORD_EFFECT_MIN;
/** A new list pushes its phrases down without banning them. */
export const WORD_EFFECT_DEFAULT = -50;

export const WORD_LIST_NAME_MAX = 80;
export const WORD_PHRASE_MAX = 200;
export const WORD_LIST_ENTRIES_MAX = 10_000;
/** The inline extras a preset keeps beside its attached lists. */
export const WORD_EXTRAS_MAX = 1000;
/** The lists one preset attaches. */
export const WORD_LISTS_ATTACHED_MAX = 32;
/** The phrases one status read answers for: a visible page, never a whole list. */
export const WORD_STATUS_PHRASES_MAX = 200;
/** The native ban's retries: how many cuts one reply may take, and how many at one place, before a listed phrase is
 *  kept and named. The status pane states them beside the native route. */
export const NATIVE_BAN_LIMITS = { maxCuts: 16, maxCutsPerPosition: 4 } as const;
/** The import text one call takes, in characters. */
export const WORD_IMPORT_TEXT_MAX = 2_000_000;

export const wordEffectSchema = z.int().min(WORD_EFFECT_MIN).max(WORD_EFFECT_MAX);
export const wordPhraseSchema = z.string().trim().min(1).max(WORD_PHRASE_MAX);
export const wordListNameSchema = z.string().trim().min(1).max(WORD_LIST_NAME_MAX);

/** One phrase with its effect: an inline extra, or a library entry under its list's effect. */
export const wordEntrySchema = z.strictObject({ phrase: wordPhraseSchema, effect: wordEffectSchema });
export type WordEntry = z.infer<typeof wordEntrySchema>;

/** Is this effect a ban? */
export function isBanEffect(effect: number): boolean {
  return effect <= WORD_EFFECT_BAN;
}

/** The key two phrases are the same entry under: case-insensitive, whitespace runs as one space. Duplicates in one list
 *  and the merge rule of an import compare by it. */
export function wordPhraseKey(phrase: string): string {
  return phrase.trim().replace(/\s+/gu, " ").toLowerCase();
}

/** A library list as every reader sees it. */
export const wordListViewSchema = z.strictObject({
  id: typeIdSchema(ID_PREFIX.wordList),
  name: wordListNameSchema,
  effect: wordEffectSchema,
  entries: z.array(wordPhraseSchema).max(WORD_LIST_ENTRIES_MAX),
  updatedAt: z.int(),
});
export type WordListView = z.infer<typeof wordListViewSchema>;

/** A library row without its entries, for the list pane. */
export const wordListSummarySchema = wordListViewSchema.omit({ entries: true }).extend({ entryCount: z.int().nonnegative() });
export type WordListSummary = z.infer<typeof wordListSummarySchema>;

export const createWordListInputSchema = z.strictObject({
  name: wordListNameSchema,
  effect: wordEffectSchema.default(WORD_EFFECT_DEFAULT),
  entries: z.array(wordPhraseSchema).max(WORD_LIST_ENTRIES_MAX).default([]),
});

export const updateWordListInputSchema = z.strictObject({
  id: typeIdSchema(ID_PREFIX.wordList),
  name: wordListNameSchema.optional(),
  effect: wordEffectSchema.optional(),
  /** Phrases to add, after the list's own; a phrase the list already holds is skipped. */
  add: z.array(wordPhraseSchema).max(WORD_LIST_ENTRIES_MAX).optional(),
});

export const wordListIdInputSchema = z.strictObject({ id: typeIdSchema(ID_PREFIX.wordList) });

/** Bulk edit: remove the named phrases from a list. */
export const removeWordsInputSchema = z.strictObject({
  id: typeIdSchema(ID_PREFIX.wordList),
  phrases: z.array(wordPhraseSchema).min(1).max(WORD_LIST_ENTRIES_MAX),
});

/** Bulk edit: move the named phrases from one list to another. A phrase the target already holds is only removed. */
export const moveWordsInputSchema = z.strictObject({
  from: typeIdSchema(ID_PREFIX.wordList),
  to: typeIdSchema(ID_PREFIX.wordList),
  phrases: z.array(wordPhraseSchema).min(1).max(WORD_LIST_ENTRIES_MAX),
});

/** The formats the one import path reads. `text` = one phrase per line, `#` starting a comment line; `json` = an array
 *  of phrases, or a list as this app exports it; `antislop` = an antislop proxy list file, rows of text, weight and
 *  boundary; `sillytavern` = SillyTavern's logit bias rows, each a `text` and a `value`. */
export const WORD_IMPORT_FORMATS = ["text", "json", "antislop", "sillytavern"] as const;
export type WordImportFormat = (typeof WORD_IMPORT_FORMATS)[number];

/** What an import does to a list that already holds phrases: `merge` keeps them and adds the new ones, `replace` keeps
 *  only the imported ones. Duplicates inside one import are always kept once. */
export const WORD_IMPORT_MODES = ["merge", "replace"] as const;
export type WordImportMode = (typeof WORD_IMPORT_MODES)[number];

export const importWordsInputSchema = z.strictObject({
  format: z.enum(WORD_IMPORT_FORMATS),
  text: z.string().max(WORD_IMPORT_TEXT_MAX),
  into: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("new"), name: wordListNameSchema, effect: wordEffectSchema.default(WORD_EFFECT_DEFAULT) }),
    z.strictObject({ kind: z.literal("existing"), id: typeIdSchema(ID_PREFIX.wordList), mode: z.enum(WORD_IMPORT_MODES) }),
  ]),
});
export type ImportWordsInput = z.infer<typeof importWordsInputSchema>;

/** Why an import line was not taken. */
export const WORD_IMPORT_SKIPS = ["duplicate", "blank", "too-long", "pattern", "unreadable"] as const;
export type WordImportSkip = (typeof WORD_IMPORT_SKIPS)[number];

const skipCount = z.int().nonnegative();
const importSkipCountsShape = {
  duplicate: skipCount,
  blank: skipCount,
  "too-long": skipCount,
  pattern: skipCount,
  unreadable: skipCount,
} satisfies Record<WordImportSkip, z.ZodInt>;

export const importWordsResultSchema = z.strictObject({
  list: wordListSummarySchema,
  added: z.int().nonnegative(),
  skipped: z.strictObject(importSkipCountsShape),
});
export type ImportWordsResult = z.infer<typeof importWordsResultSchema>;

/** What the active chat connection does with one entry. `native-ban` = the reply is cut before it and regenerated;
 *  `native-push` = cut once where it appears and regenerated with its first token pushed down; `proxy` = the antislop
 *  proxy in front of the server takes it; `server-ban` = the server bans it itself; `bias` = it rides as the server's
 *  logit bias on its tokens; `unused` = nothing is done with it, and `detail` says why. */
export const WORD_ROUTES = ["native-ban", "native-push", "proxy", "server-ban", "bias", "unused"] as const;
export type WordRoute = (typeof WORD_ROUTES)[number];

export const wordStatusInputSchema = z.strictObject({ entries: z.array(wordEntrySchema).max(WORD_STATUS_PHRASES_MAX) });

export const wordStatusSchema = z.strictObject({ phrase: z.string(), route: z.enum(WORD_ROUTES), detail: z.string() });
export type WordStatus = z.infer<typeof wordStatusSchema>;

/** The status read: the chat connection it asked, by its label, or `null` when the owner has none; and each entry's route. */
export const wordStatusResultSchema = z.strictObject({
  connection: z.string().nullable(),
  entries: z.array(wordStatusSchema),
});
export type WordStatusResult = z.infer<typeof wordStatusResultSchema>;
