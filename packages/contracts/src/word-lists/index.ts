// The Word lists library (D358): named lists of phrases, each list with one effect on the logit-bias scale, from
// boost through push down to ban. A preset attaches lists by name, keeps a few inline extras, and points its slop list at
// a library list (the `wordLists`, `wordExtras` and `slopList` params of `packages/contracts/src/preset/index.ts`).
// Users enter words only; inference routes each entry to the connection's own mechanism, and the status read names it.

import type { UserId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { normalizePhrase } from "@orb/kit/phrase-ban";
import { z } from "zod";

/** The effect scale every server's `logit_bias` also uses runs from this ban, its bottom, to {@link WORD_EFFECT_MAX}: a
 *  positive value boosts, a negative one pushes down, and the bottom bans, so the phrase is never kept where it can be
 *  cut. */
export const WORD_EFFECT_BAN = -100;
export const WORD_EFFECT_MAX = 100;
/** A new list pushes its phrases down without banning them. */
export const WORD_EFFECT_DEFAULT = -50;

export const WORD_LIST_NAME_MAX = 80;
export const WORD_LIST_DESCRIPTION_MAX = 2000;
export const WORD_PHRASE_MAX = 200;
export const WORD_LIST_ENTRIES_MAX = 10_000;
/** The inline extras the editor adds beside a preset's attached lists; a long list belongs in the library. A preset lifted
 *  from the retired per-preset knobs keeps every entry it had, past this. */
export const WORD_EXTRAS_MAX = 1000;
/** The lists one preset attaches. */
export const WORD_LISTS_ATTACHED_MAX = 32;
/** The phrases one status read answers for: a visible page, never a whole list. */
export const WORD_STATUS_PHRASES_MAX = 200;
/** The native ban's retries: how many cuts one reply may take, and how many at one place, before a listed phrase is
 *  kept and named. The status pane states them beside the native route. */
export const NATIVE_BAN_LIMITS = { maxCuts: 16, maxCutsPerPosition: 4 } as const;
/** Why the native ban cut a reply: `ban` = a banned phrase, cut every time it appears; `push` = a pushed-down phrase,
 *  cut once where it appears. */
export const WORD_CUT_REASONS = ["ban", "push"] as const;
export type WordCutReason = (typeof WORD_CUT_REASONS)[number];

/** One cut the native ban made in a reply: the listed entry it cut, as the list holds it, and why. Host text: the
 *  entry is the host's preset or library phrase, so only {@link WordCutCounts} reaches the room. */
export const wordCutSchema = z.strictObject({ phrase: z.string(), reason: z.enum(WORD_CUT_REASONS) });
export type WordCut = z.infer<typeof wordCutSchema>;

/** How many cuts a reply took, per reason: the part of {@link WordCut} every room member may read. */
export const wordCutCountsSchema = z.strictObject({ ban: z.int().nonnegative(), push: z.int().nonnegative() } satisfies Record<WordCutReason, z.ZodInt>);
export type WordCutCounts = z.infer<typeof wordCutCountsSchema>;

/** The counts of `cuts`, or `undefined` when the reply took none, so a reply with no cuts carries nothing. */
export function wordCutCountsOf(cuts: readonly WordCut[] | undefined): WordCutCounts | undefined {
  if (cuts === undefined || cuts.length === 0) {
    return undefined;
  }
  const counts: Record<WordCutReason, number> = { ban: 0, push: 0 };
  for (const cut of cuts) {
    counts[cut.reason] += 1;
  }
  return counts;
}

/** The import text one call takes, in characters. */
export const WORD_IMPORT_TEXT_MAX = 2_000_000;

export const wordEffectSchema = z.int().min(WORD_EFFECT_BAN).max(WORD_EFFECT_MAX);
export const wordPhraseSchema = z.string().trim().min(1).max(WORD_PHRASE_MAX);
export const wordListNameSchema = z.string().trim().min(1).max(WORD_LIST_NAME_MAX);
/** What a list is for, in its owner's words. Untrimmed, so an autosave mid-word keeps the typed space; the write stores a
 *  blank one as none. */
export const wordListDescriptionSchema = z.string().max(WORD_LIST_DESCRIPTION_MAX);

/** One phrase with its effect: an inline extra, or a library entry under its list's effect. */
export const wordEntrySchema = z.strictObject({ phrase: wordPhraseSchema, effect: wordEffectSchema });
export type WordEntry = z.infer<typeof wordEntrySchema>;

/** Is this effect a ban? */
export function isBanEffect(effect: number): boolean {
  return effect <= WORD_EFFECT_BAN;
}

/** The key two phrases are the same entry under: the phrase ban's own normal form, so two phrases the ban reads as one are
 *  one entry. Duplicates in one list, the merge rule of an import and a turn's allowed names compare by it. */
export function wordPhraseKey(phrase: string): string {
  return normalizePhrase(phrase);
}

/** Where a shipped list comes from: the work, its author, its home and its licence. The seed of a shipped list sets it,
 *  and a backup restore carries it back as the bundle holds it, so the owner's own round trip stays faithful. The
 *  single-list import reads phrases only, so a shared file never presents itself as a shipped, licensed list. */
export const wordListSourceSchema = z.strictObject({
  name: z.string().min(1),
  author: z.string().min(1),
  url: z.url(),
  licence: z.string().min(1),
});
export type WordListSource = z.infer<typeof wordListSourceSchema>;

/** A library list as every reader sees it. `source` is `null` on a list the user made; `description` is `null` on a list
 *  nobody described. */
export const wordListViewSchema = z.strictObject({
  id: typeIdSchema(ID_PREFIX.wordList),
  name: wordListNameSchema,
  description: wordListDescriptionSchema.nullable(),
  effect: wordEffectSchema,
  entries: z.array(wordPhraseSchema).max(WORD_LIST_ENTRIES_MAX),
  source: wordListSourceSchema.nullable(),
  updatedAt: z.int(),
});
export type WordListView = z.infer<typeof wordListViewSchema>;

/** A library row without its entries, for the list pane. */
export const wordListSummarySchema = wordListViewSchema.omit({ entries: true }).extend({ entryCount: z.int().nonnegative() });
export type WordListSummary = z.infer<typeof wordListSummarySchema>;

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

// How a preset names a list: attached among its word lists, or as its slop list.
const WORD_LIST_USES = ["attached", "slop"] as const;
export type WordListUse = (typeof WORD_LIST_USES)[number];

// One owned preset that names a list.
const wordListPresetUseSchema = z.strictObject({
  id: typeIdSchema(ID_PREFIX.preset),
  name: z.string(),
  uses: z.array(z.enum(WORD_LIST_USES)).min(1),
});
export type WordListPresetUse = z.infer<typeof wordListPresetUseSchema>;

/** The usage read: the owner's presets that name one list, oldest first. A rename or delete changes what each one gets. */
export const wordListUsageSchema = z.strictObject({ presets: z.array(wordListPresetUseSchema) });
export type WordListUsage = z.infer<typeof wordListUsageSchema>;

/** The owner's presets that name the list `listName`, oldest first. */
export type PresetsNamingWordListOp = (ownerId: UserId, listName: string) => Promise<readonly WordListPresetUse[]>;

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

/** What an import did: the list it filled, the phrases it added, the phrases a replace removed, and each skip. */
export const importWordsResultSchema = z.strictObject({
  list: wordListSummarySchema,
  added: z.int().nonnegative(),
  removed: z.int().nonnegative(),
  skipped: z.strictObject(importSkipCountsShape),
});
export type ImportWordsResult = z.infer<typeof importWordsResultSchema>;

/** What an import would do, read before it writes: the phrases it adds, the phrases a replace removes, and each skip. */
export const importWordsPreviewSchema = z.strictObject({
  added: z.int().nonnegative(),
  removed: z.int().nonnegative(),
  skipped: z.strictObject(importSkipCountsShape),
});
export type ImportWordsPreview = z.infer<typeof importWordsPreviewSchema>;

/** What the active chat connection does with one entry. `native-ban` = the reply is cut before it and regenerated;
 *  `native-push` = cut once where it appears and regenerated with its first token pushed down; `proxy` = the antislop
 *  proxy in front of the server takes it; `server-ban` = the server bans it itself; `bias` = it rides as the server's
 *  logit bias on its tokens; `unused` = nothing is done with it, and `detail` says why. */
export const WORD_ROUTES = ["native-ban", "native-push", "proxy", "server-ban", "bias", "unused"] as const;
export type WordRoute = (typeof WORD_ROUTES)[number];

// Why an entry takes the route it does where the route alone does not say: `metered` = a hosted service, which never
// uses the lists; `not-taken` = the model takes neither word bias nor banned phrases; `no-ban` = the server bans no
// phrases; `no-bias` = the server takes no word bias; `one-token-only` = the server bans a phrase by its tokens, so only
// a one-token phrase; `spaced-form` = the server would ban it only at the start of a line; `not-tokenized` = the
// server's tokenizer did not answer for it.
const WORD_STATUS_REASONS = ["metered", "not-taken", "no-ban", "no-bias", "one-token-only", "spaced-form", "not-tokenized"] as const;
export type WordStatusReason = (typeof WORD_STATUS_REASONS)[number];

export const wordStatusInputSchema = z.strictObject({ entries: z.array(wordEntrySchema).max(WORD_STATUS_PHRASES_MAX) });

// One entry's route on the Chat connection; `reason` is set where the route is `unused`.
const wordStatusSchema = z.strictObject({ phrase: z.string(), route: z.enum(WORD_ROUTES), reason: z.enum(WORD_STATUS_REASONS).nullable() });
export type WordStatus = z.infer<typeof wordStatusSchema>;

/** The status read: the owner's Chat connection by its label and model, the pair the Connections list names a row by, or
 *  `null` when the Chat role has no model (and `entries`
 *  is empty); whether that row is a metered service, which never uses the lists; whether it is an antislop proxy, which
 *  uses its own slop list; and each entry's route. */
export const wordStatusResultSchema = z.strictObject({
  connection: z.strictObject({ label: z.string(), model: z.string() }).nullable(),
  metered: z.boolean(),
  antislop: z.boolean(),
  entries: z.array(wordStatusSchema),
});
export type WordStatusResult = z.infer<typeof wordStatusResultSchema>;

/** Why a word-list write was refused: the list would pass its cap, phrases moved to their own list, or an unreadable file. */
export const WORD_LIST_REFUSAL_CODE = {
  importUnreadable: "word_import_unreadable",
  moveToSelf: "word_list_move_to_self",
  tooLarge: "word_list_too_large",
} as const;
