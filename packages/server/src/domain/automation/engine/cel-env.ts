// domain/automation/engine/cel-env — build the LIVE CEL activation for a dispatch. Where the
// dry-run runs over an empty/host-supplied env, this reads the REAL planes for a firing rule: the chat's
// runtime fold cache (`vars`) + config-plane picks (`choice`) through the injected chat ops, the rule AUTHOR's
// per-user globals (never the triggering member's namespace) and the narrow chat projection. The resolved
// `event` fact rides `event`. The clock is not here: it is per rule (`dry-run.ts::ruleClock`), and these planes
// are shared by every rule of one scope and author in a batch. The predicate then evaluates via the dry-run's
// `evaluatePredicate` (one CEL path for test + live).

import type { AutomationCelPlanes, TriggerFact } from "@orb/contracts/automation";
import type { Db } from "@orb/db";
import type { ChatId, UserId } from "@orb/kit/ids";
import type { AutomationOps } from "../contract/ops.ts";
import { countChatMessages } from "../persistence/canon-reads.ts";
import { listGlobalVariables } from "../persistence/queries.ts";

/** The author's per-user globals as the CEL `global` map.
 *
 *  BUILT WITH `Object.fromEntries`, NOT A LOOP OF ASSIGNMENTS. The global-variable key schema bounds the
 *  length and refuses only a NUL (`globalVariableKeySchema`), so a user may legitimately name a global
 *  `__proto__` — and `out[row.key] = row.value` for that name hits the setter INHERITED from
 *  `Object.prototype`, creating no own property. The row existed, `get`/`list` showed it, and CEL could not
 *  see it: a variable that reads as set everywhere except where it is used. `fromEntries` DEFINES each
 *  property, so every legal key survives the projection. */
async function authorGlobals(db: Db, authorUserId: UserId): Promise<Record<string, string>> {
  const rows = await listGlobalVariables(db, authorUserId);
  return Object.fromEntries(rows.map((row) => [row.key, row.value]));
}

/** Build the live CEL planes for a rule dispatch; the dispatch adds the rule's own clock. `chatId` is the RULE's
 *  chat (a domain-bus event has no chat of its own — the rule's chat supplies vars/choice/messageCount), or NULL
 *  for an owner-GLOBAL rule.
 *
 *  A GLOBAL RULE DOES THREE FEWER READS, and that is correctness before it is cost: there is no room whose
 *  variable fold, choice picks or message count could be read, so the chat plane is built EMPTY. It is also
 *  never BOUND — the binding builders omit the three chat-keyed roots entirely for a chat-less frame
 *  (`substrate/dry-run.ts::toCelBindings`, `substrate/macro-render.ts`), so nothing can read these empties and
 *  mistake them for a real quiet room. The fields exist only because `AutomationCelEnv` keeps them REQUIRED,
 *  which is the ruling that leaves every existing preset predicate and the cel-goldens vector untouched.
 *
 *  A prompt transform builds its env here too, with no `fact` (it applies inside the turn pipeline, where no trigger
 *  fact exists) and with the pipeline's own `vars` snapshot in place of the fold-cache read. */
export async function buildCelEnv(args: {
  readonly ops: AutomationOps;
  readonly db: Db;
  readonly authorUserId: UserId;
  readonly chatId: ChatId | null;
  readonly fact?: TriggerFact;
  readonly vars?: Record<string, string>;
}): Promise<AutomationCelPlanes> {
  const { ops, db, authorUserId, chatId, fact } = args;
  const event = fact === undefined ? {} : { event: fact };
  if (chatId === null) {
    const global = await authorGlobals(db, authorUserId);
    return { ...event, vars: {}, choice: {}, global, chat: { id: "", messageCount: 0 } };
  }
  const [vars, choice, global, messageCount] = await Promise.all([
    args.vars ?? ops.chat.readVariables(chatId),
    ops.chat.readChoicePicks(chatId),
    authorGlobals(db, authorUserId),
    countChatMessages(db, chatId),
  ]);
  return { ...event, vars, choice, global, chat: { id: chatId, messageCount } };
}
