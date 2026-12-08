// The role-floor step: any history a caller hands a transcript turn leaves legal for the model's resolved turn facts.
// SHAPE arranges the chat room's history (names, injections, scoping, the preset knob); this step is the guarantee for
// every caller, so a buddy step, a side generation or a forced round meets the same floor. It reads the level through
// `roleLevelFor` and the system-row rule through `midHistorySystemFold` and `trailingSystemFold`, the homes SHAPE also
// calls, so a history SHAPE built is already legal and passes untouched:
//
//   1. fold a system row the level or the model does not take where it sits into bare user text;
//   2. at every level but `none`, inline each speaker name into its row (`inlineSpeaker`), so two speakers' rows can
//      share one turn and each stays attributed, and join adjacent system rows (`joinRoleText`);
//   3. at every level but `none`, make adjacent user or assistant rows one turn without joining their text. Where the
//      backend states that its wire groups consecutive same-role rows itself (`SameRoleCarriage`), the rows go apart and
//      the wire makes them one message of parts; elsewhere this step makes one message with every row's parts. The
//      backend states it because it is a fact of its converter, which no route or server changes.
//
// A row that carries a tool part, reasoning, its own options or a wire hint keeps its own message and its name,
// because grouping would move what belongs to one row onto the whole run.

import type { ResolvedWarning, RoleHandling, SystemRowPlacement } from "@orb/contracts/inference";
import {
  inlineSpeaker,
  joinRoleText,
  midHistorySystemFold,
  roleLevelFor,
  SYSTEM_ROW_PLACEMENT,
  trailingSystemFold,
  turnsLevelFor,
  WARNING_CODE,
} from "@orb/contracts/inference";
import type { ChatHistoryMessage, HistoryRole, TranscriptChatRequest } from "../contract/chat.ts";
import { generationReadOf } from "../contract/resolved.ts";
import type { FlooredHistory } from "../contract/v4.ts";

/** The history a turn sends on its route, and the warning that names what the step changed. */
export interface RoleFloorTurn {
  readonly history: FlooredHistory;
  readonly warnings: readonly ResolvedWarning[];
}

/** What a backend states about its own wire: whether it makes consecutive same-role user or assistant rows one message
 *  of parts by itself. A wire that does gets the rows apart, so its converter never sees a merged row it would
 *  re-spell. */
export interface SameRoleCarriage {
  readonly wireGroupsSameRole: boolean;
}

/** The history after the system-row fold and the name step, before grouping: every row field it holds reaches the
 *  wire, since grouping joins only rows with no field beside their role and content. */
export interface FlooredRows {
  readonly level: RoleHandling;
  readonly rows: readonly ChatHistoryMessage[];
  readonly warnings: readonly ResolvedWarning[];
}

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
// No row is put ahead of a trailing run here, so it is never cued.
function folds(rows: readonly ChatHistoryMessage[], index: number, lastDelivered: number, facts: FoldFacts): boolean {
  if (index > lastDelivered) {
    return trailingSystemFold(facts.placement, facts.midConversationSystem, rows[lastDelivered]?.role, false) !== undefined;
  }
  const before = nearestRole(rows.slice(0, index).toReversed());
  const after = nearestRole(rows.slice(index + 1));
  return midHistorySystemFold(facts.placement, before, after, facts.historySystemRows) !== null;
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
  if (row.providerOptions !== undefined || row.wireMeta !== undefined || row.toolExchange === true) {
    return false;
  }
  // A tool row's parts are tool results, which no part check admits.
  return row.role === "system" || row.content.every((part) => JOINABLE_PARTS.has(part.type));
}

function joins(previous: ChatHistoryMessage, row: ChatHistoryMessage, wireGroups: boolean): boolean {
  if (previous.role !== row.role || !isPlainRow(previous) || !isPlainRow(row) || !isLive(previous) || !isLive(row)) {
    return false;
  }
  return row.role === "system" || !wireGroups;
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

// One turn of two rows. System text joins, because a system row's content is one string; user and assistant rows keep
// every part, so each row's boundary survives inside the one message.
function joinRows(previous: ChatHistoryMessage, row: ChatHistoryMessage): ChatHistoryMessage {
  if (previous.role === "system" && row.role === "system") {
    return { ...previous, content: joinRoleText([previous.content, row.content]) };
  }
  if (previous.role === "user" && row.role === "user") {
    return { ...previous, content: [...previous.content, ...row.content] };
  }
  if (previous.role === "assistant" && row.role === "assistant") {
    // `isPlainRow` admitted only text and file parts, which are the user row's part kinds.
    return { ...previous, content: [...previous.content.filter(isJoinedPart), ...row.content.filter(isJoinedPart)] };
  }
  return row;
}

function isJoinedPart(part: Extract<ChatHistoryMessage, { readonly role: "assistant" }>["content"][number]): part is JoinedPart {
  return JOINABLE_PARTS.has(part.type);
}

// The rows as the wire receives them: each same-role run one turn. Grouping only spells turns the history already holds,
// so it raises no warning.
function groupSameRole(rows: readonly ChatHistoryMessage[], wireGroups: boolean): readonly ChatHistoryMessage[] {
  const out: ChatHistoryMessage[] = [];
  for (const row of rows) {
    const previous = out.at(-1);
    if (previous !== undefined && joins(previous, row, wireGroups)) {
      out[out.length - 1] = joinRows(previous, row);
      continue;
    }
    out.push(row);
  }
  return out.length === rows.length ? rows : out;
}

function reshapedWarning(folded: number, inlined: number): ResolvedWarning {
  const changes = [
    ...(folded === 0 ? [] : [`${String(folded)} system row${folded === 1 ? "" : "s"} folded into user text`]),
    ...(inlined === 0 ? [] : [`${String(inlined)} speaker name${inlined === 1 ? "" : "s"} written into the row text`]),
  ];
  return {
    code: WARNING_CODE.historyReshapedForRoleFloor,
    message: `the history broke this model's role floor: ${changes.join("; ")}`,
  };
}

/** The rows `req` sends after the fold and the name step, beside one warning when a row's content changed. */
export function flooredRowsOf(req: TranscriptChatRequest): FlooredRows {
  const read = generationReadOf(req.connection);
  const knob = req.params.advanced?.roleHandling;
  const level = roleLevelFor(read, knob);
  const { midConversationSystem, historySystemRows } = turnsLevelFor(read, knob);
  const fold = foldSystemRows(req.history, { placement: SYSTEM_ROW_PLACEMENT[level], midConversationSystem, historySystemRows });
  const named = level === "none" ? { rows: fold.rows, inlined: 0 } : inlineNames(fold.rows);
  const unchanged = fold.folded === 0 && named.inlined === 0;
  return { level, rows: unchanged ? req.history : named.rows, warnings: unchanged ? [] : [reshapedWarning(fold.folded, named.inlined)] };
}

/** The history `req` sends on a wire with `carriage`, legal for the route's resolved turn facts and the preset's message
 *  handling, beside one warning when a row's content changed. */
export function roleFloorTurnOf(req: TranscriptChatRequest, carriage: SameRoleCarriage): RoleFloorTurn {
  const { level, rows, warnings } = flooredRowsOf(req);
  const floored = level === "none" ? rows : groupSameRole(rows, carriage.wireGroupsSameRole);
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- law 4: the FlooredHistory brand mints only at this step (UNSAFE_CAST_HOMES)
  return { history: floored as FlooredHistory, warnings };
}

/** Whether this turn makes each same-role run one turn: every level but `none`. A wire that groups consecutive rows
 *  itself reads this to decide whether to group. */
export function mergesSameRole(req: TranscriptChatRequest): boolean {
  return roleLevelFor(generationReadOf(req.connection), req.params.advanced?.roleHandling) !== "none";
}
