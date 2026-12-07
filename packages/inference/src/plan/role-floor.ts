// The role-floor step: any history a caller hands a transcript turn leaves legal for the model's resolved turn facts.
// SHAPE arranges the chat room's history (names, injections, scoping, the preset knob); this step is the guarantee for
// every caller, so a buddy step, a side generation or a forced round meets the same floor. It does only two things,
// each the way SHAPE's own delivery and squash do them, so a history SHAPE built is already legal and passes untouched:
//
//   1. fold a system row the level or the model does not take where it sits into bare user text (SYSTEM_ROW_PLACEMENT,
//      `turns.midConversationSystem` for a run that ends the history, `turns.historySystemRows` for one inside it);
//   2. at every level but `none`, inline each speaker name into its row (`inlineSpeaker`) and join adjacent same-role
//      rows with the squash separator. SHAPE's names pass does the same on a merging level: a surviving name field
//      would keep two speakers' rows apart, so two humans posting back to back would reach the wire as the adjacent
//      pair the floor forbids. Inlined, the rows merge and each speaker stays attributed.
//
// A turn whose cache plan keeps block ends (the policy the backend resolved) keeps user and assistant runs apart, as
// SHAPE's `canonApart` does: the wire groups them (the openai-compat body's same-role fold, the Messages converter), so a marked block never grows.
// A row that carries a tool part, reasoning, its own options, a wire hint or a distinct speaker name keeps its own
// message, because joining would move what belongs to one row onto the whole run.

import type { LanguageModelV4TextPart } from "@ai-sdk/provider";
import type { ResolvedWarning, SystemRowPlacement } from "@orb/contracts/inference";
import { inlineSpeaker, ROLE_MERGE_SEPARATOR, roleLevelFor, SYSTEM_ROW_PLACEMENT, turnsLevelFor, WARNING_CODE } from "@orb/contracts/inference";
import type { ChatHistoryMessage, HistoryRole, TranscriptChatRequest } from "../contract/chat.ts";
import type { ResolvedCachePolicy } from "../contract/resolve.ts";
import { generationReadOf } from "../contract/resolved.ts";

/** The history a turn sends on its route, and the warning that names what the step changed. */
export interface RoleFloorTurn {
  readonly history: readonly ChatHistoryMessage[];
  readonly warnings: readonly ResolvedWarning[];
}

/** The roles a system run may follow in its legal slot: the user's side of the conversation. */
const USER_SIDE: ReadonlySet<HistoryRole> = new Set<HistoryRole>(["user", "tool"]);
const JOINABLE_PARTS: ReadonlySet<string> = new Set(["text", "file"]);

function isLive(row: ChatHistoryMessage): boolean {
  if (row.role === "system") {
    return row.content.trim().length > 0;
  }
  return row.content.some((part) => part.type !== "text" || part.text.trim().length > 0);
}

/** The role of the nearest row in `rows` (walked in the order given) that reaches the wire as a non-system row. */
function nearestRole(rows: readonly ChatHistoryMessage[]): HistoryRole | undefined {
  return rows.find((row) => row.role !== "system" && isLive(row))?.role;
}

interface FoldFacts {
  readonly placement: SystemRowPlacement;
  readonly midConversationSystem: boolean;
  readonly historySystemRows: boolean;
}

// Whether the system row at `index` folds. A run after the last delivered row is the trailing run; every other run sits
// inside the history. Verdicts read the input rows, so a fold never becomes the neighbour that makes the next row legal.
function folds(rows: readonly ChatHistoryMessage[], index: number, lastDelivered: number, facts: FoldFacts): boolean {
  if (facts.placement === "fold") {
    return true;
  }
  if (index > lastDelivered) {
    const before = rows[lastDelivered]?.role;
    return !facts.midConversationSystem || (facts.placement === "slot" && (before === undefined || !USER_SIDE.has(before)));
  }
  const before = nearestRole(rows.slice(0, index).toReversed());
  const after = nearestRole(rows.slice(index + 1));
  const outOfSlot = facts.placement === "slot" && !(before !== undefined && USER_SIDE.has(before) && after === "assistant");
  return outOfSlot || !facts.historySystemRows;
}

function foldSystemRows(rows: readonly ChatHistoryMessage[], facts: FoldFacts): { readonly rows: readonly ChatHistoryMessage[]; readonly folded: number } {
  const lastDelivered = rows.findLastIndex((row) => row.role !== "system" && isLive(row));
  let folded = 0;
  const out = rows.map((row, index): ChatHistoryMessage => {
    if (row.role !== "system" || !isLive(row) || !folds(rows, index, lastDelivered, facts)) {
      return row;
    }
    folded += 1;
    // A fold delivers the row as user text in its neutral frame, which for a system note is the bare text.
    return { role: "user", content: [{ type: "text", text: row.content.trim() }] };
  });
  return { rows: out, folded };
}

// A row whose fields beside its role and content belong to it alone. Absent fields are spelled `undefined` by some
// producers, which is no field.
function isPlainRow(row: ChatHistoryMessage): boolean {
  const extras = row.providerOptions !== undefined || row.wireMeta !== undefined || row.toolExchange === true;
  if (extras || row.role === "tool") {
    return false;
  }
  return row.role === "system" || row.content.every((part) => JOINABLE_PARTS.has(part.type));
}

function joins(previous: ChatHistoryMessage, row: ChatHistoryMessage, keepApart: boolean): boolean {
  if (previous.role !== row.role || !isPlainRow(previous) || !isPlainRow(row) || !isLive(previous) || !isLive(row)) {
    return false;
  }
  if (previous.name !== undefined && row.name !== undefined && previous.name !== row.name) {
    return false;
  }
  return row.role === "system" || !keepApart;
}

type JoinedPart = Extract<ChatHistoryMessage, { readonly role: "user" }>["content"][number];

// The row with its speaker inlined ahead of its text and no name field. Only a row the join may merge is inlined: a
// row that keeps its own message (a tool exchange, reasoning, its own options) keeps its name too.
function inlineName(row: ChatHistoryMessage): ChatHistoryMessage | undefined {
  if (row.name === undefined || (row.role !== "user" && row.role !== "assistant") || !isPlainRow(row)) {
    return undefined;
  }
  const { name, ...rest } = row;
  const parts: readonly JoinedPart[] = row.role === "user" ? row.content : row.content.filter(isJoinedPart);
  const [first, ...tail] = parts;
  const content: JoinedPart[] =
    first?.type === "text" ? [{ ...first, text: inlineSpeaker(name, first.text) }, ...tail] : [{ type: "text", text: inlineSpeaker(name, "") }, ...parts];
  return { ...rest, role: row.role, content };
}

function inlineNames(rows: readonly ChatHistoryMessage[]): { readonly rows: readonly ChatHistoryMessage[]; readonly inlined: number } {
  let inlined = 0;
  const out = rows.map((row) => {
    const named = inlineName(row);
    if (named === undefined) {
      return row;
    }
    inlined += 1;
    return named;
  });
  return { rows: out, inlined };
}

// Two runs of parts as one, the boundary text parts joined with the separator, as a string join of their rows reads.
function joinParts(head: readonly JoinedPart[], tail: readonly JoinedPart[]): JoinedPart[] {
  const last = head.at(-1);
  const first = tail[0];
  if (last?.type === "text" && first?.type === "text" && last.providerOptions === undefined && first.providerOptions === undefined) {
    const text: LanguageModelV4TextPart = { type: "text", text: `${last.text}${ROLE_MERGE_SEPARATOR}${first.text}` };
    return [...head.slice(0, -1), text, ...tail.slice(1)];
  }
  return [...head, ...tail];
}

function joinRows(previous: ChatHistoryMessage, row: ChatHistoryMessage): ChatHistoryMessage {
  if (previous.role === "system" && row.role === "system") {
    return { ...previous, content: `${previous.content}${ROLE_MERGE_SEPARATOR}${row.content}` };
  }
  if (previous.role === "user" && row.role === "user") {
    return { ...previous, content: joinParts(previous.content, row.content) };
  }
  if (previous.role === "assistant" && row.role === "assistant") {
    // `isPlainRow` admitted only text and file parts, which are the user row's part kinds.
    return { ...previous, content: joinParts(previous.content.filter(isJoinedPart), row.content.filter(isJoinedPart)) };
  }
  return row;
}

function isJoinedPart(part: Extract<ChatHistoryMessage, { readonly role: "assistant" }>["content"][number]): part is JoinedPart {
  return JOINABLE_PARTS.has(part.type);
}

function joinSameRole(rows: readonly ChatHistoryMessage[], keepApart: boolean): { readonly rows: readonly ChatHistoryMessage[]; readonly joined: number } {
  const out: ChatHistoryMessage[] = [];
  let joined = 0;
  for (const row of rows) {
    const previous = out.at(-1);
    if (previous !== undefined && joins(previous, row, keepApart)) {
      out[out.length - 1] = joinRows(previous, row);
      joined += 1;
      continue;
    }
    out.push(row);
  }
  return { rows: out, joined };
}

function reshapedWarning(folded: number, inlined: number, joined: number): ResolvedWarning {
  const changes = [
    ...(folded === 0 ? [] : [`${String(folded)} system row${folded === 1 ? "" : "s"} folded into user text`]),
    ...(inlined === 0 ? [] : [`${String(inlined)} speaker name${inlined === 1 ? "" : "s"} written into the row text`]),
    ...(joined === 0 ? [] : [`${String(joined)} row${joined === 1 ? "" : "s"} joined into the same-role row before`]),
  ];
  return {
    code: WARNING_CODE.historyReshapedForRoleFloor,
    message: `the history broke this model's role floor: ${changes.join("; ")}`,
  };
}

/** The history `req` sends on its route, legal for the route's resolved turn facts and the preset's message handling,
 *  beside one warning when anything changed. A legal history comes back as the same array with no warning. `cache` is
 *  the policy the route's backend resolved for this turn. */
export function roleFloorTurnOf(req: TranscriptChatRequest, cache: ResolvedCachePolicy): RoleFloorTurn {
  const read = generationReadOf(req.connection);
  const knob = req.params.advanced?.roleHandling;
  const level = roleLevelFor(read, knob);
  const { midConversationSystem, historySystemRows } = turnsLevelFor(read, knob);
  const fold = foldSystemRows(req.history, { placement: SYSTEM_ROW_PLACEMENT[level], midConversationSystem, historySystemRows });
  const named = level === "none" ? { rows: fold.rows, inlined: 0 } : inlineNames(fold.rows);
  const join = level === "none" ? { rows: named.rows, joined: 0 } : joinSameRole(named.rows, cache.plan.prefix.preservesBlockEnds);
  if (fold.folded === 0 && named.inlined === 0 && join.joined === 0) {
    return { history: req.history, warnings: [] };
  }
  return { history: join.rows, warnings: [reshapedWarning(fold.folded, named.inlined, join.joined)] };
}
