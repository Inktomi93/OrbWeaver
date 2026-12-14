import {
  WORD_EFFECT_DEFAULT,
  WORD_LIST_ENTRIES_MAX,
  WORD_STATUS_PHRASES_MAX,
  wordEffectSchema,
  wordEntrySchema,
  wordListDescriptionSchema,
  wordListNameSchema,
  wordPhraseSchema,
} from "@orb/contracts/word-lists";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";

export const createWordListInputSchema = z.strictObject({
  name: wordListNameSchema,
  description: wordListDescriptionSchema.nullable().optional(),
  effect: wordEffectSchema.default(WORD_EFFECT_DEFAULT),
  entries: z.array(wordPhraseSchema).max(WORD_LIST_ENTRIES_MAX).default([]),
});

/** Change a list's description or effect, or add phrases. A rename is its own verb, since it changes what every preset
 *  naming the list gets. */
export const updateWordListInputSchema = z.strictObject({
  id: typeIdSchema(ID_PREFIX.wordList),
  /** `null` clears it; absent leaves it. */
  description: wordListDescriptionSchema.nullable().optional(),
  effect: wordEffectSchema.optional(),
  /** Phrases to add, after the list's own; a phrase the list already holds is skipped. */
  add: z.array(wordPhraseSchema).max(WORD_LIST_ENTRIES_MAX).optional(),
});

/** A rename that also renames the list in every preset naming it, in one write, so those presets keep using it. */
export const renameWordListInputSchema = z.strictObject({
  id: typeIdSchema(ID_PREFIX.wordList),
  name: wordListNameSchema,
  renamePresets: z.boolean(),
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

export const wordStatusInputSchema = z.strictObject({ entries: z.array(wordEntrySchema).max(WORD_STATUS_PHRASES_MAX) });
