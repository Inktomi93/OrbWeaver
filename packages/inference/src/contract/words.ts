// The params a chat turn sends, typed by whether its word lists are expanded (D358). The lists are read once per turn,
// before its route is chosen: the caller mints a `WordedIntent` and hands that one value to the turn-route door and to
// the send, so the probe and the send weigh the same knobs and a list edited mid-turn cannot split them. An intent
// that states no word field needs no expansion and is a `WordFreeIntent` by its type.

import type { ResolvedWarning } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";

/** The key a minted intent holds its expansion's drops under. Module-private to the package: no caller outside it can
 *  write one, so only the expansion mints a {@link WordedIntent}. */
export const WORD_EXPANSION: unique symbol = Symbol("word-expansion");

const WORD_FIELDS = ["wordLists", "wordExtras", "slopList"] as const;
type WordField = (typeof WORD_FIELDS)[number];

/** An intent that states no word list, extra or slop list: nothing to expand. */
export type WordFreeIntent = UserIntent & { readonly [K in WordField]?: undefined };

/** An intent whose word lists and extras are expanded into `logitBias` and `bannedStrings`, beside the drops the
 *  expansion named. A slop list that rides by name on an antislop proxy keeps its name. */
export type WordedIntent = Omit<UserIntent, "wordLists" | "wordExtras"> & {
  readonly wordLists?: undefined;
  readonly wordExtras?: undefined;
  readonly [WORD_EXPANSION]: readonly ResolvedWarning[];
};

/** The params a chat turn hands its route door and its send. */
export type SentIntent = WordedIntent | WordFreeIntent;

/** `next`, a reshaping of `from` that changes no word field, carrying `from`'s expansion: an expanded intent stays
 *  expanded and keeps the drops it named, and a word-free one stays word-free. */
export function reshapedIntent(from: SentIntent, next: UserIntent): SentIntent {
  const { wordLists: _lists, wordExtras: _extras, ...rest } = next;
  if (isWorded(from)) {
    return { ...rest, [WORD_EXPANSION]: from[WORD_EXPANSION] };
  }
  const { slopList: _slop, ...free } = rest;
  return free;
}

/** Has the expansion minted `intent`? */
export function isWorded(intent: UserIntent): intent is WordedIntent {
  return WORD_EXPANSION in intent;
}
