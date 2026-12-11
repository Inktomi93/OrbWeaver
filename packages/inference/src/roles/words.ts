// The executor's word-list step (D358): every chat turn and every side generation reads the owner's attached lists here,
// once, before the route is chosen, so the route selector and every planner see the knobs the lists expand into.

import type { ResolvedWarning } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import { statesKnob } from "@orb/contracts/preset";
import type { ChatRequest } from "../contract/chat.ts";
import type { Resolved } from "../contract/resolved.ts";
import { generationOf } from "../contract/resolved.ts";
import type { ReadWordListsOp } from "../contract/runtime.ts";
import type { WordRow } from "../plan/words.ts";
import { carriesWords, expandWords, wordListNamesOf } from "../plan/words.ts";

type WordKnobs = Pick<UserIntent, "wordLists" | "wordExtras" | "bannedStrings" | "logitBias" | "slopList">;

function rowOf(connection: Resolved, names: readonly string[] | undefined): WordRow {
  const generation = generationOf(connection);
  return {
    antislop: connection.features.antislop,
    metered: connection.provider.metered,
    listsStated: statesKnob(generation, "wordLists"),
    slopStated: statesKnob(generation, "slopList"),
    names,
  };
}

async function expanded<K extends WordKnobs>(
  read: ReadWordListsOp,
  connection: Resolved,
  knobs: K,
  names: readonly string[] | undefined,
): Promise<ReturnType<typeof expandWords<K>>> {
  const row = rowOf(connection, names);
  const wanted = wordListNamesOf(knobs, row);
  const lists = wanted.length === 0 ? [] : await read(connection.ownerId, wanted);
  return expandWords(knobs, lists, row);
}

/** The chat turn with its word lists expanded into its params, beside the drops the expansion names. */
export async function chatTurnWithWords<R extends ChatRequest>(
  read: ReadWordListsOp,
  req: R,
): Promise<{ readonly req: R; readonly warnings: readonly ResolvedWarning[] }> {
  if (!carriesWords(req.params)) {
    return { req, warnings: [] };
  }
  const { knobs, warnings } = await expanded(read, req.connection, req.params, req.slopAllowNames);
  return { req: { ...req, params: knobs }, warnings };
}

/** A side generation's flat preset fields with its word lists expanded, beside the drops the expansion names. */
export async function sideGenWithWords<R extends WordKnobs & { readonly connection: Resolved; readonly slopAllowNames?: readonly string[] | undefined }>(
  read: ReadWordListsOp,
  req: R,
): Promise<{ readonly req: R; readonly warnings: readonly ResolvedWarning[] }> {
  if (!carriesWords(req)) {
    return { req, warnings: [] };
  }
  const { knobs, warnings } = await expanded(read, req.connection, req, req.slopAllowNames);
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
