// The Agent SDK's projection of a backend-neutral chat turn (`ChatTurnInput`) onto its own request arm. The
// stateful backend wants a session SEED (the transcript before this turn) plus a PROMPT (the trailing user
// rows); with both it resumes its cached session and reseeds on divergence, so history rides the session
// instead of being re-sent flattened every turn. Tool and system rows ride the seed as their own frames, a
// history with NO trailing user row seeds everything and asks the host-authored continuation stub, and a paired
// tool exchange rides as real `tool_use`/`tool_result` blocks. The caller's tools mount as an in-process MCP
// server whose handlers run the caller's `execute` — the SDK owns the loop, the caller keeps every decision
// about the call. These are this backend's representation rules; the caller hands over one neutral shape and
// never learns them (D177).

import { mintToolCallId } from "@orb/contracts/chat";
import { isPlainObject } from "@orb/kit/guards";
import type {
  AgentSdkChatRequest,
  AgentSeedBlock,
  AgentSeedTurn,
  AgentToolServer,
  ChatHistoryMessage,
  ChatToolOffer,
  ChatTurnInput,
  HistoryMediaKind,
} from "#contract";
import { AGENT_CONTINUATION_PROMPT_STUB, AGENT_PROMPT_TAIL_JOINER, mediaKindOf } from "#contract";
import type { AgentToolSpec } from "#src/contract/agent-sdk-backend.ts";
import { withExamplesInDescription } from "#src/plan/structured.ts";
import { AGENT_ROW_LABEL_COPY, DROPPED_FILE_COPY, DROPPED_MEDIA_COPY, DROPPED_PART_COPY } from "./seed-copy.ts";
import { createAgentToolServer } from "./tool-server.ts";
import { MCP_NAMESPACE, MCP_SERVER_VERSION } from "./translate.ts";

// One part of a non-system history row — DERIVED from the request contract's row, never re-spelled: this module
// maps the parts it is handed onto seed frames, and this alias is the type of what is already in its hand. A system
// row's content is a string.
type HistoryPart = Exclude<ChatHistoryMessage, { readonly role: "system" }>["content"][number];

// What a non-text content part leaves behind in a seed frame's text, per kind: one marker for every part would make a
// real `tool` row (a `tool-result` part, no text) announce itself as `Tool result: [Image]`, a false statement about
// the transcript that hides the drop. It names the kind, never the payload: a tool result's bytes would widen what the
// request carries. A file part names its media kind (`DROPPED_MEDIA_TEXT`).
//
// A mapped Record, not a switch: biome's type service calls every case of a switch over a value typed
// `Exclude<HistoryPart, {type:"text"}>` unreachable. A new content-part member is a missing property here and fails `tsc`.
const DROPPED_PART_TEXT: Record<Exclude<HistoryPart["type"], "text" | "file">, string> = DROPPED_PART_COPY;

const DROPPED_FILE_TEXT = DROPPED_FILE_COPY;
const DROPPED_MEDIA_TEXT: Record<HistoryMediaKind, string> = DROPPED_MEDIA_COPY;

function droppedPartText(part: Exclude<HistoryPart, { readonly type: "text" }>): string {
  if (part.type !== "file") {
    return DROPPED_PART_TEXT[part.type];
  }
  const kind = mediaKindOf(part);
  return kind === null ? DROPPED_FILE_TEXT : DROPPED_MEDIA_TEXT[kind];
}

// A row's parts as text: a system row's own string, every other row's parts rendered part by part.
function rowPartsText(m: ChatHistoryMessage, parts: readonly HistoryPart[] | undefined): string {
  if (m.role === "system") {
    return m.content;
  }
  return (parts ?? m.content).map((c) => (c.type === "text" ? c.text : droppedPartText(c))).join("");
}

// One rendered row: a non-text part leaves the marker naming its own kind; the wire `name` label is stamped into the
// text (seed frames carry no `name` field). `parts` defaults to the whole row and is narrowed by the seed builder, which
// lifts the parts that ride as real SDK blocks out first. An empty render takes no name stamp: an empty row is not a turn.
function agentRowText(m: ChatHistoryMessage, parts?: readonly HistoryPart[]): string {
  const text = rowPartsText(m, parts);
  if (text.length === 0) {
    return "";
  }
  return m.name !== undefined && m.name.length > 0 ? `${m.name}: ${text}` : text;
}

// Lift the depth-0 mid-conversation system rows (kept only when `turns.midConversationSystem`) off the history. On this
// backend the system-authority channel at the tail is the `UserPromptSubmit` hook, not a transcript row: the projection
// carries the extracted text as `tailSystem`, and the volatile injection never enters the recorded transcript, so the
// session-versus-seed comparator still matches next turn (resume, not reseed).
//
// The system band is not always tail-final: a trailing user nudge can follow it (`[…, system, user-nudge]`). A pure
// trailing-run scan would miss the band and let system-authority text fall into the prompt tail as user content. So this
// scans for the contiguous system run and lifts it even when non-system rows trail it; those rows stay in `rows`.
//
// A system run inside the history is not reachable here only while no agent-sdk capability cell declares
// `turns.historySystemRows` (only a live probe may flip one). This walk-back would lift a mid-array run out of position,
// so a cell declaring it on this wire must change this function first.
function extractTrailingSystemRows(history: readonly ChatHistoryMessage[]): {
  readonly rows: readonly ChatHistoryMessage[];
  readonly systemText: string | null;
} {
  // Walk back past a trailing NON-system tail (the appended nudge — at most a short user run) to find the end
  // of the system band, then past the system run to its start. `[…, system, user-nudge]` → sysStart..sysEnd
  // brackets the system rows; everything else (canon head + the nudge tail) stays in `rows`.
  let sysEnd = history.length;
  while (sysEnd > 0 && history[sysEnd - 1]?.role !== "system") {
    sysEnd -= 1; // skip the trailing nudge (non-system) rows
  }
  let sysStart = sysEnd;
  while (sysStart > 0 && history[sysStart - 1]?.role === "system") {
    sysStart -= 1; // the contiguous system run
  }
  if (sysStart === sysEnd) {
    return { rows: history, systemText: null }; // no system rows to lift
  }
  const text = history
    .slice(sysStart, sysEnd)
    .map((m) => agentRowText(m))
    .filter((t) => t.length > 0)
    .join(AGENT_PROMPT_TAIL_JOINER);
  // Drop the system band; keep the canon head AND the nudge tail (the nudge is a real user turn).
  const rows = [...history.slice(0, sysStart), ...history.slice(sysEnd)];
  return { rows, systemText: text.length > 0 ? text : null };
}

// The turn label a history row announces itself with. Total over the role union, and that is a security property: a
// partial record with a `?? "User"` default would render every tool result as `User: <tool output>`, promoting
// attacker-influenced bytes (a fetched page, a databank row, a search hit) from data the model may reason about to an
// instruction apparently authored by the human. Total, not defaulted, so a new role member with no label here fails
// `tsc` instead of silently inheriting the user's voice. The label is the only thing that says whose voice a
// `user`-framed row speaks in.
const AGENT_ROW_LABELS: Record<ChatHistoryMessage["role"], string> = AGENT_ROW_LABEL_COPY;

// How each history role rides the session seed. Total: `frame` is the SDK frame role (the seed vocabulary has exactly
// two, `AgentSeedTurn`), and `announce` says whether the frame's text must carry its own label. A role with no native
// frame (`tool`, `system`) can only ride as a `user` frame, so it must announce itself or it wears the human's voice.
// `announce` governs the text half only: a tool exchange that rides as real `tool_use`/`tool_result` blocks needs no
// label, and `seedBlocksFor` stamps one only on what is left as prose. The `tool` row's `user` frame carries the
// blocks and claims nothing about who spoke.
const AGENT_SEED_FRAMES: Record<ChatHistoryMessage["role"], { readonly frame: AgentSeedTurn["role"]; readonly announce: boolean }> = {
  user: { frame: "user", announce: false },
  assistant: { frame: "assistant", announce: false },
  system: { frame: "user", announce: true },
  tool: { frame: "user", announce: true },
};

// Split the history into the session seed and the prompt this turn queries with. Total: every history reaches the SDK
// as frames plus one prompt.
//
// The seed is the structural arm: `buildSeedFrames` (`./session/frames.ts`) emits one `SessionStoreEntry` per seed
// turn, so content inside a frame cannot create another frame. A `tool` row therefore never forces a flat string: it
// rides as an announced `user` frame.
//
// The tail is the trailing run of `user` rows, never "everything after the last assistant": a `tool` row after the
// last assistant would otherwise become the query prompt, tool output handed to the model as the human's own message.
// The tail carries no host labels, so there is nothing in it for content to imitate.
//
// No tail means the host-authored `AGENT_CONTINUATION_PROMPT_STUB` is the prompt and the whole history seeds. That case
// is live: a tool exchange leaves `[…, assistant, tool]` on a recursion's next request. Rows keep their bytes, since
// they are separate frames.
//
// An empty-text row is not a turn and never becomes a frame: `content: [{type:"text", text:""}]` is a body the
// Anthropic wire rejects, which would fail every later turn on that lineage.
function splitAgentHistory(history: readonly ChatHistoryMessage[]): { readonly seed: readonly AgentSeedTurn[]; readonly prompt: string } {
  let tailStart = history.length;
  while (tailStart > 0 && history[tailStart - 1]?.role === "user") {
    tailStart -= 1;
  }
  const tail = history
    .slice(tailStart)
    .map((m) => agentRowText(m))
    .filter((t) => t.length > 0)
    .join(AGENT_PROMPT_TAIL_JOINER);
  // An empty tail means the trailing user run said nothing (or there was none): the whole history seeds and the
  // stub is the query. Never a blank prompt, and never a bare tool row promoted to one.
  const seedRows = tail.length > 0 ? history.slice(0, tailStart) : history;
  return { seed: seedTurnsFor(seedRows), prompt: tail.length > 0 ? tail : AGENT_CONTINUATION_PROMPT_STUB };
}

// The tool-call ids whose exchange may ride the seed structurally: both halves present and adjacent, a `tool-call` part
// on an assistant row answered by a `tool-result` with the same id in the tool run that immediately follows it.
//
// Adjacency is fail-closed. The Anthropic wire requires every `tool_use` to be answered by a `tool_result` in the very
// next message and refuses an orphan in either direction, so a seed that emits half a pair is a 400 on every later turn
// of that lineage. A history can arrive half-paired (a context-window slide cuts between the call and its result), so
// the unpaired half degrades to announced text and the turn still runs.
//
// Parseability is part of the same question: the wire's `tool_use.input` is an object, and a call whose arguments did
// not parse to one cannot become a valid `tool_use`. The decision is made here, with the pair, or the frame builder
// would drop one half of a pair this function had blessed and mint the orphan itself.
function pairedToolCallIds(history: readonly ChatHistoryMessage[]): ReadonlySet<string> {
  const paired = new Set<string>();
  history.forEach((row, index) => {
    if (row.role !== "assistant") {
      return;
    }
    const answered = answeredIdsAfter(history, index);
    for (const part of row.content) {
      if (part.type === "tool-call" && answered.has(part.toolCallId) && isPlainObject(part.input)) {
        paired.add(part.toolCallId);
      }
    }
  });
  return paired;
}

// The tool-call ids answered by the run of `tool` rows immediately following `index`, the only place the wire accepts
// an answer.
function answeredIdsAfter(history: readonly ChatHistoryMessage[], index: number): ReadonlySet<string> {
  const answered = new Set<string>();
  for (let j = index + 1; j < history.length; j += 1) {
    const row = history[j];
    if (row?.role !== "tool") {
      break;
    }
    for (const part of row.content) {
      if (part.type === "tool-result") {
        answered.add(part.toolCallId);
      }
    }
  }
  return answered;
}

// Does this part ride as a real SDK block rather than announced text? Only a tool part whose other half is present and
// adjacent (`pairedToolCallIds`).
function ridesAsBlock(part: HistoryPart, paired: ReadonlySet<string>): part is Extract<AgentSeedBlock, { type: "tool-call" | "tool-result" }> {
  return (part.type === "tool-call" || part.type === "tool-result") && paired.has(part.toolCallId);
}

// One history row's seed blocks: the rendered text (label- and name-stamped) first, then the structural tool blocks in
// their own order, the shape a tool loop produces. A structural block takes no label: `Tool result:` is a host claim
// the model has to believe, where a `tool_result` block is a role the wire itself carries. The label survives for what
// still rides as text (a degraded pair, a system row), so nothing wears the human's voice by default.
function seedBlocksFor(m: ChatHistoryMessage, paired: ReadonlySet<string>): AgentSeedBlock[] {
  const structural: AgentSeedBlock[] = [];
  const rendered: HistoryPart[] = [];
  for (const part of m.role === "system" ? [] : m.content) {
    if (ridesAsBlock(part, paired)) {
      structural.push(part);
    } else {
      rendered.push(part);
    }
  }
  const text = agentRowText(m, m.role === "system" ? undefined : rendered);
  const labelled = text.length > 0 && AGENT_SEED_FRAMES[m.role].announce ? `${AGENT_ROW_LABELS[m.role]}: ${text}` : text;
  return [...(labelled.length > 0 ? [{ type: "text", text: labelled } as const] : []), ...structural];
}

// The seed: one turn per history row, except that a contiguous run of `tool` rows folds into one `user` turn. Every
// `tool_result` answering one assistant message must ride in a single following user message, and a tool loop emits
// one `tool` row per executed call, so a row-per-turn seed would split a two-call batch across two user messages and
// 400. A row that renders to nothing contributes no frame.
function seedTurnsFor(rows: readonly ChatHistoryMessage[]): AgentSeedTurn[] {
  const paired = pairedToolCallIds(rows);
  const seed: AgentSeedTurn[] = [];
  // A same-role run is one frame with a block per row: the seed alternates, though the wire does not require it (the
  // Anthropic API combines consecutive same-role turns). This backend takes no history through the role-floor step,
  // which makes the run one message on every other wire.
  const push = (frame: AgentSeedTurn): void => {
    const last = seed.at(-1);
    if (last?.role === frame.role) {
      seed[seed.length - 1] = { role: frame.role, content: [...last.content, ...frame.content] };
      return;
    }
    seed.push(frame);
  };
  let i = 0;
  while (i < rows.length) {
    const row = rows[i];
    if (row === undefined) {
      i += 1;
      continue;
    }
    if (row.role === "tool") {
      const run = foldToolRun(rows, i, paired);
      if (run.content.length > 0) {
        push({ role: AGENT_SEED_FRAMES.tool.frame, content: run.content });
      }
      i = run.next;
      continue;
    }
    const content = seedBlocksFor(row, paired);
    if (content.length > 0) {
      push({ role: AGENT_SEED_FRAMES[row.role].frame, content });
    }
    i += 1;
  }
  return seed;
}

// The blocks of the whole contiguous `tool` run starting at `start`, plus the index after it.
function foldToolRun(rows: readonly ChatHistoryMessage[], start: number, paired: ReadonlySet<string>): { content: AgentSeedBlock[]; next: number } {
  const content: AgentSeedBlock[] = [];
  let i = start;
  while (i < rows.length) {
    const row = rows[i];
    if (row === undefined || row.role !== "tool") {
      break;
    }
    content.push(...seedBlocksFor(row, paired));
    i += 1;
  }
  return { content, next: i };
}

// The caller's executable tools as the in-process MCP server this backend mounts. Each handler hands one call to the
// caller's `execute` and maps its outcome onto the MCP `CallToolResult`; the caller decides everything after a call.
//
// The call id is synthesized here, because the SDK owns the loop and hands no provider tool-call id to a wrapped
// handler: a per-server ordinal (`mcp_<name>_<n>`, counted across every tool on the server) that only distinguishes the
// turn's records.
function mountToolOffer(offer: ChatToolOffer): AgentToolServer {
  let ordinal = 0;
  const tools: readonly AgentToolSpec[] = offer.definitions.map((definition) => ({
    name: definition.name,
    // The MCP tool has no examples slot, so a definition's `inputExamples` ride its description.
    description: withExamplesInDescription(definition).description ?? "",
    inputSchema: definition.inputShape,
    handler: async (args: Record<string, unknown>) => {
      ordinal += 1;
      const outcome = await offer.execute({
        toolCallId: mintToolCallId(`mcp_${definition.name}_${ordinal}`),
        name: definition.name,
        arguments: JSON.stringify(args),
      });
      return {
        content: [{ type: "text", text: outcome.text }],
        ...(outcome.isError ? { isError: true } : {}),
      };
    },
  }));
  return createAgentToolServer({ name: MCP_NAMESPACE, version: MCP_SERVER_VERSION, tools });
}

/**
 * The neutral turn → this backend's request arm. Trailing depth-0 system rows are lifted out of the transcript into
 * `tailSystem`, because the SDK delivers mid-conversation system authority through the `UserPromptSubmit` hook rather
 * than as history rows; the system prompt keeps only the system-region halves. The history then splits into seed
 * frames and a prompt; the executable tools mount as an MCP server with the offer's round ceiling; the terminal tools
 * ride their own channel, which the runner mounts deny-on-use (`./terminal-tools.ts`). Every other stated field rides, so
 * the runner carries it or names its drop (`packages/inference/src/backends/wire/chat-request-witness.ts`);
 * `reasoningTags` stays behind, because the engine's post-hoc pass splits this wire's reply.
 */
export function toAgentSdkChatRequest(input: ChatTurnInput, connection: AgentSdkChatRequest["connection"]): AgentSdkChatRequest {
  const extract = extractTrailingSystemRows(input.history);
  const split = splitAgentHistory(extract.rows);
  const offer = input.tools?.offer;
  const terminal = input.tools?.terminal;
  return {
    // The whole resolved connection rides the request: provider row, credential, folded features, extras and
    // capability. The runtime picks the wire off it; nothing here re-derives a routing fact.
    connection,
    params: input.params,
    onObservedResult: input.onObservedResult,
    onRouteChosen: input.onRouteChosen,
    systemPrompt: input.systemPrompt,
    ...(input.posture !== undefined ? { posture: input.posture } : {}),
    ...(input.responseCache !== undefined ? { responseCache: input.responseCache } : {}),
    ...(input.attachmentQuality !== undefined ? { attachmentQuality: input.attachmentQuality } : {}),
    ...(input.cacheBreakpointDepth !== undefined ? { cacheBreakpointDepth: input.cacheBreakpointDepth } : {}),
    ...(input.speakerNames !== undefined ? { speakerNames: input.speakerNames } : {}),
    ...(extract.systemText !== null ? { tailSystem: extract.systemText } : {}),
    ...(offer !== undefined
      ? {
          toolServer: mountToolOffer(offer),
          toolTurnLimit: offer.turnLimit,
          ...(offer.afterRound === undefined ? {} : { toolRoundGate: offer.afterRound }),
        }
      : {}),
    // responseFormat rides the SDK's own outputFormat (json_schema) — never silently dropped.
    ...(input.responseFormat !== undefined ? { responseFormat: input.responseFormat } : {}),
    // The TERMINAL channel (D112): the runner mounts these as its own deny-on-use MCP server and hands the
    // co-emitted calls back on `result.toolCalls` — the SAME field the array wires report.
    ...(terminal !== undefined ? { terminalTools: terminal } : {}),
    // The seed rides so the RUNNER names its drop (`prefill_reasoning_dropped`): the SDK prompt has no slot
    // for a continuation row, but a stated seed must never vanish at this projection in silence.
    ...(input.prefillReasoning !== undefined ? { prefillReasoning: input.prefillReasoning } : {}),
    ...(input.onEvent !== undefined ? { onEvent: input.onEvent } : {}),
    chatId: input.chatId,
    buddyStep: input.buddyStep,
    onDelta: input.onDelta,
    seed: split.seed,
    prompt: split.prompt,
    signal: input.signal,
  };
}
