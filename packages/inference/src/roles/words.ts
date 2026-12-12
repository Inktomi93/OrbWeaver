// The word-list step (D358): every chat turn and every side generation reads the owner's attached lists here, once,
// before the route is chosen, so the route selector and every planner see the knobs the lists expand into. A chat turn's
// caller mints its `WordedIntent` here and hands the same value to the turn-route door and the send; a side generation
// expands in the executor, its one send.

import type { ResolvedWarning } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { Resolved } from "../contract/resolved.ts";
import type { ReadWordListsOp } from "../contract/runtime.ts";
import type { SentIntent, WordedIntent } from "../contract/words.ts";
import { isWorded, WORD_EXPANSION } from "../contract/words.ts";
import { carriesWords, expandWords, wordListNamesOf, wordRowOf } from "../plan/words.ts";

type WordKnobs = Pick<UserIntent, "wordLists" | "wordExtras" | "bannedStrings" | "logitBias" | "slopList">;

async function expanded<K extends WordKnobs>(
  read: ReadWordListsOp,
  connection: Resolved,
  knobs: K,
  names: readonly string[] | undefined,
): Promise<ReturnType<typeof expandWords<K>>> {
  const row = wordRowOf(connection, names);
  const wanted = wordListNamesOf(knobs, row);
  const lists = wanted.length === 0 ? [] : await read(connection.ownerId, wanted);
  return expandWords(knobs, lists, row);
}

/** `intent` with its word lists expanded for a turn on `connection` that leaves `names` alone (`null`: the send states
 *  none), beside the drops the expansion names. */
export async function wordedIntent(read: ReadWordListsOp, connection: Resolved, intent: UserIntent, names: readonly string[] | null): Promise<WordedIntent> {
  const { knobs, warnings } = await expanded(read, connection, intent, names ?? undefined);
  return { ...knobs, [WORD_EXPANSION]: warnings };
}

// The word knobs and drops of an expansion a route probe already minted.
function mintedWords(words: WordedIntent): {
  readonly knobs: Pick<UserIntent, "bannedStrings" | "logitBias" | "slopList">;
  readonly warnings: readonly ResolvedWarning[];
} {
  return { knobs: { bannedStrings: words.bannedStrings, logitBias: words.logitBias, slopList: words.slopList }, warnings: words[WORD_EXPANSION] };
}

/** The drops a turn's word expansion named; a word-free intent names none. */
export function wordWarningsOf(intent: SentIntent): readonly ResolvedWarning[] {
  return isWorded(intent) ? intent[WORD_EXPANSION] : [];
}

/** A side generation's flat preset fields with its word lists expanded, beside the drops the expansion names. A request
 *  that carries the expansion its route probe minted (`words`) reads no list again. */
export async function sideGenWithWords<
  R extends WordKnobs & {
    readonly connection: Resolved;
    readonly slopAllowNames?: readonly string[] | undefined;
    readonly words?: WordedIntent | undefined;
  },
>(read: ReadWordListsOp, req: R): Promise<{ readonly req: R; readonly warnings: readonly ResolvedWarning[] }> {
  if (!carriesWords(req)) {
    return { req, warnings: [] };
  }
  const { knobs, warnings } = req.words === undefined ? await expanded(read, req.connection, req, req.slopAllowNames) : mintedWords(req.words);
  // The fields the expansion settles are written whole, so a spread of the request cannot keep a value it removed.
  return {
    req: {
      ...req,
      wordLists: undefined,
      wordExtras: undefined,
      bannedStrings: knobs.bannedStrings,
      logitBias: knobs.logitBias,
      slopList: knobs.slopList,
    },
    warnings,
  };
}
