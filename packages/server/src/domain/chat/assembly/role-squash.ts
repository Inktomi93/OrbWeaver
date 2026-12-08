// domain/chat/assembly/role-squash — the SHAPE-phase same-role pass.
//
// A merging level joins each adjacent run of system rows into one row (`joinRoleText`) and keeps every user and
// assistant row its own row, stored rows and injections alike. The inference role-floor step, or the wire where it
// groups runs itself, makes each user or assistant run one message with a part per row, so a stored row keeps its
// bytes and an injection never rides inside a player's text. Which rows form a run is `sameRoleRuns`, the one
// adjacency rule SHAPE and the step both read.

import { joinRoleText, sameRoleRuns } from "@orb/contracts/inference";
import type { MessageId } from "@orb/kit/ids";
import type { MessageRole } from "@orb/kit/message-role";

/** One shaped history row, as the naming, squash and budget passes read it and as it reaches the completion runners.
 *  File-local to assembly (the cross-boundary wire shape is the providers' ChatHistoryMessage). `role` is the full
 *  `MessageRole` axis: `system` appears only as a capability-kept injection row, never a canon row. */
export interface SquashRow {
  readonly role: MessageRole;
  readonly content: string;
  readonly name?: string;
  readonly messageId?: MessageId | undefined;
}

/** The stored rows that replay a tool exchange: such a row keeps its place even when its text is empty. */
interface SquashOptions {
  readonly replayToolMessageIds?: ReadonlySet<MessageId> | undefined;
}

/**
 * The INPUT INDICES each delivered row is made of: one entry per delivered row. An empty or whitespace-only row is
 * dropped and appears in no entry, unless it replays a tool exchange. A system run is one entry; every other row is
 * its own.
 *
 * Exported because SHAPE's content-free row trace (`ShapeTrace.rows`) has to answer "which inputs became THIS
 * delivered row", and re-deriving the rule there would be a second home free to drift from the rows it describes.
 */
export function squashRuns(history: readonly SquashRow[], opts: SquashOptions = {}): readonly (readonly number[])[] {
  const kept = history.flatMap((row, index) => {
    const toolRow = row.messageId !== undefined && opts.replayToolMessageIds?.has(row.messageId) === true;
    return row.content.trim().length > 0 || toolRow ? [{ index, role: row.role, joins: row.role === "system" }] : [];
  });
  return sameRoleRuns(kept).map((run) => run.flatMap((at) => kept[at]?.index ?? []));
}

/** The rows {@link squashRuns} delivers: a system run joined into its first row, every other row as it is. */
export function squashSameRole<T extends SquashRow>(history: readonly T[], opts: SquashOptions = {}): T[] {
  return squashRuns(history, opts).flatMap((run) => {
    const rows = run.flatMap((index) => history[index] ?? []);
    const [head] = rows;
    if (head === undefined) {
      return [];
    }
    return rows.length === 1 ? [head] : [{ ...head, content: joinRoleText(rows.map((row) => row.content)) }];
  });
}
