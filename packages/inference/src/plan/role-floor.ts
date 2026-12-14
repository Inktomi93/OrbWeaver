// The role-floor step: any history a caller hands a transcript turn leaves legal for the model's resolved turn facts.
// SHAPE arranges the chat room's history (names, injections, scoping, the preset knob); this step is the guarantee for
// every caller, so a buddy step, a side generation or a forced round meets the same floor. It reads the level through
// `roleLevelFor`, the system-row rule through `systemRowFolds` and the adjacency rule through `sameRoleRuns`, the homes
// SHAPE also calls, so a history SHAPE built is already legal and passes untouched:
//
//   1. fold a system row the level or the model does not take where it sits into bare user text;
//   2. at every level but `none`, inline each speaker name into its row (`inlineSpeaker`), so two speakers' rows can
//      share one turn and each stays attributed, and join adjacent system rows (`joinRoleText`);
//   3. at every level but `none`, make adjacent user or assistant rows one turn. The backend states per role how its
//      converter carries a run (`SameRoleCarriage`): where it groups consecutive rows itself the rows go apart, where it
//      sends a message of parts the step makes one message with every row's parts, and where it sends one item per
//      text part the step joins the run's text (`joinRoleText`). The backend states it because it is a fact of its
//      converter, which no route or server changes.
//
// A row that carries a tool part, reasoning, its own options or a wire hint keeps its own message and its name,
// because grouping would move what belongs to one row onto the whole run.
//
// The step never opens a history on a user row, even at `strict`. SHAPE's opening row is the preset's new-chat marker,
// text the user owns, and the step has none to write; no vendor row in `docs/law/model-matrix-anthropic.md` refuses an
// assistant opening ("First turn from `assistant`"). A caller-built history that opens on the model goes out as built.

import type { RoleHandling, SystemRowFacts } from "@orb/contracts/inference";
import { joinRoleText, roleLevelFor, SYSTEM_ROW_PLACEMENT, sameRoleRuns, systemRowFolds, turnsLevelFor, WARNING_CODE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import { inlineSpeaker } from "@orb/kit/speaker-label";
import type { ScrubbedWarning } from "#contract";
import type { FlooredHistory } from "#src/contract/role-floor.ts";
import { NO_PROVIDER_SECRETS, quotedText } from "#src/contract/sanitize.ts";
import type { ChatHistoryMessage } from "../contract/chat.ts";
import type { Resolved } from "../contract/resolved.ts";
import { generationReadOf } from "../contract/resolved.ts";

/** The history a turn sends on its route, and the warning that names what the step changed. */
export interface RoleFloorTurn {
  readonly history: FlooredHistory;
  readonly warnings: readonly ScrubbedWarning[];
}

const SAME_ROLE_SPELLINGS = ["wire", "parts", "text"] as const;
type SameRoleSpelling = (typeof SAME_ROLE_SPELLINGS)[number];

/** What a backend states about its own converter, per role a run can share a turn in. `wire`: the converter makes
 *  consecutive rows one message itself, so the step leaves them apart and the converter never re-spells a merged row.
 *  `parts`: it sends one message per row and keeps a message's parts, so the step makes the run one message of parts.
 *  `text`: it sends one item per text part, so the step joins the run's text into one part. */
export interface SameRoleCarriage {
  readonly user: SameRoleSpelling;
  readonly assistant: SameRoleSpelling;
}

/** The history after the system-row fold and the name step, before grouping: every row field it holds reaches the
 *  wire, since grouping joins only rows with no field beside their role and content. */
export interface FlooredRows {
  readonly level: RoleHandling;
  readonly rows: readonly ChatHistoryMessage[];
  readonly warnings: readonly ScrubbedWarning[];
}

type HistoryPartType = Exclude<ChatHistoryMessage, { readonly role: "system" }>["content"][number]["type"];

const JOINABLE_PARTS: ReadonlySet<HistoryPartType> = new Set<HistoryPartType>(["text", "file"]);

function isLive(row: ChatHistoryMessage): boolean {
  if (row.role === "system") {
    return row.content.trim().length > 0;
  }
  return row.content.some((part) => part.type !== "text" || part.text.trim().length > 0);
}

function foldSystemRows(rows: readonly ChatHistoryMessage[], facts: SystemRowFacts): { readonly rows: readonly ChatHistoryMessage[]; readonly folded: number } {
  const verdicts = systemRowFolds(
    rows.map((row) => ({ role: row.role, live: isLive(row) })),
    facts,
  );
  let folded = 0;
  const out = rows.map((row, index): ChatHistoryMessage => {
    if (row.role !== "system" || (verdicts[index] ?? null) === null) {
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
  if (row.providerOptions !== undefined || row.wireMeta !== undefined || row.toolExchange === true || row.turnCue === true) {
    return false;
  }
  // A tool row's parts are tool results, which no part check admits.
  return row.role === "system" || row.content.every((part) => JOINABLE_PARTS.has(part.type));
}

// Whether the row may share a message with its same-role neighbours here. A run the wire groups itself stays apart, and
// a run whose text joins takes only text parts.
function joins(row: ChatHistoryMessage, carriage: SameRoleCarriage): boolean {
  if (!(isPlainRow(row) && isLive(row))) {
    return false;
  }
  if (row.role !== "user" && row.role !== "assistant") {
    return row.role === "system";
  }
  const spelling = carriage[row.role];
  return spelling === "parts" || (spelling === "text" && row.content.every((part) => part.type === "text"));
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

// A run the wire carries as one text per part: its parts, all text (`joins` admitted no other), as one text part.
function joinedText(row: ChatHistoryMessage): ChatHistoryMessage {
  if (row.role !== "user" && row.role !== "assistant") {
    return row;
  }
  const texts = row.content.flatMap((part) => (part.type === "text" ? [part.text] : []));
  return { ...row, content: [{ type: "text", text: joinRoleText(texts) }] };
}

function isJoinedPart(part: Extract<ChatHistoryMessage, { readonly role: "assistant" }>["content"][number]): part is JoinedPart {
  return JOINABLE_PARTS.has(part.type);
}

// The rows as the wire receives them: each same-role run one turn. Grouping only spells turns the history already holds,
// so it raises no warning.
function groupSameRole(rows: readonly ChatHistoryMessage[], carriage: SameRoleCarriage): readonly ChatHistoryMessage[] {
  const runs = sameRoleRuns(rows.map((row) => ({ role: row.role, joins: joins(row, carriage) })));
  if (runs.length === rows.length) {
    return rows;
  }
  return runs.flatMap((run) => {
    const members = run.flatMap((index) => rows[index] ?? []);
    const [head, ...rest] = members;
    if (head === undefined) {
      return [];
    }
    const joined = rest.reduce(joinRows, head);
    const spelling = joined.role === "user" || joined.role === "assistant" ? carriage[joined.role] : undefined;
    return [rest.length > 0 && spelling === "text" ? joinedText(joined) : joined];
  });
}

function reshapedWarning(folded: number, inlined: number): ScrubbedWarning {
  const changes = [
    ...(folded === 0 ? [] : [`${String(folded)} system row${folded === 1 ? "" : "s"} folded into user text`]),
    ...(inlined === 0 ? [] : [`${String(inlined)} speaker name${inlined === 1 ? "" : "s"} written into the row text`]),
  ];
  return {
    code: WARNING_CODE.historyReshapedForRoleFloor,
    message: quotedText(`the history broke this model's role floor: ${changes.join("; ")}`, NO_PROVIDER_SECRETS),
  };
}

/** What the step reads of a turn: the history, the route's turn facts and the preset's message handling. A transcript
 *  request is one, and so is the history an Agent SDK turn seeds from. */
export interface RoleFloorInput {
  readonly connection: Pick<Resolved, "capability" | "facts" | "connectionId">;
  readonly params: UserIntent;
  readonly history: readonly ChatHistoryMessage[];
}

/** The rows `req` sends after the fold and the name step, beside one warning when a row's content changed. */
export function flooredRowsOf(req: RoleFloorInput): FlooredRows {
  const read = generationReadOf(req.connection);
  const knob = req.params.advanced?.roleHandling;
  const level = roleLevelFor(read, knob);
  const { midConversationSystem, historySystemRows } = turnsLevelFor(read, knob);
  const fold = foldSystemRows(req.history, { placement: SYSTEM_ROW_PLACEMENT[level], midConversationSystem, historySystemRows, cued: false });
  const named = level === "none" ? { rows: fold.rows, inlined: 0 } : inlineNames(fold.rows);
  const unchanged = fold.folded === 0 && named.inlined === 0;
  return { level, rows: unchanged ? req.history : named.rows, warnings: unchanged ? [] : [reshapedWarning(fold.folded, named.inlined)] };
}

/** The history `req` sends on a wire with `carriage`, legal for the route's resolved turn facts and the preset's message
 *  handling, beside one warning when a row's content changed. */
export function roleFloorTurnOf(req: RoleFloorInput, carriage: SameRoleCarriage): RoleFloorTurn {
  const { level, rows, warnings } = flooredRowsOf(req);
  const floored = level === "none" ? rows : groupSameRole(rows, carriage);
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- law 4: the FlooredHistory brand mints only at this step (UNSAFE_CAST_HOMES)
  return { history: floored as FlooredHistory, warnings };
}

/** Whether this turn makes each same-role run one turn: every level but `none`. A wire that groups consecutive rows
 *  itself reads this to decide whether to group. */
export function mergesSameRole(req: Pick<RoleFloorInput, "connection" | "params">): boolean {
  return roleLevelFor(generationReadOf(req.connection), req.params.advanced?.roleHandling) !== "none";
}
