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
import { createAgentToolServer } from "./index.ts";
import { MCP_NAMESPACE, MCP_SERVER_VERSION } from "./translate.ts";

/**
 * One part of a non-system history row — DERIVED from the request contract's row, never re-spelled: this module
 * maps the parts it is handed onto seed frames, and this alias is the type of what is already in its hand. A system
 * row's content is a string.
 */
type HistoryPart = Exclude<ChatHistoryMessage, { readonly role: "system" }>["content"][number];

/**
 * What a NON-TEXT content part leaves behind in a seed frame's text — TOTAL over the part union, because the
 * honest answer is per-KIND. One marker for every part makes a real `tool` row — which carries a `tool-result`
 * part and no text (the caller's tool loop materializes it) — announce itself to the model as
 * `Tool result: [Image]`: a false statement about the transcript, and one that hides the drop (the model cannot
 * tell that bytes it was told about are missing).
 *
 * NAMES THE KIND, NEVER THE PAYLOAD. Emitting a tool result's bytes here would widen what the request carries —
 * the separate structural arm, not a rendering decision. The wording follows the house drop vocabulary
 * (`[<kind> omitted]`). A file part names its media kind ({@link DROPPED_MEDIA_TEXT}).
 *
 * A MAPPED RECORD, not a switch (§5.5 admits both, and only one of them lints): a `switch` over a value typed
 * `Exclude<HistoryPart, {type:"text"}>` makes biome's type service call EVERY case unreachable
 * (`noUnnecessaryConditions` (off in `tooling/src/biome-config/policy.config.ts`) — the computed-type sibling of the cross-module-union and
 * intersection cases). The Record keeps the enforcement identical: a new content-part member is a missing
 * property here and fails `tsc`.
 */
const DROPPED_PART_TEXT: Record<Exclude<HistoryPart["type"], "text" | "file">, string> = {
  // The Agent SDK is a subprocess with no reasoning-replay channel, so a replayed thinking part cannot ride
  // here. Named rather than blank for the same reason as the rest: a silent drop tells the model the turn had
  // no reasoning, which is a false statement about the transcript.
  reasoning: "[reasoning omitted]",
  "reasoning-file": "[reasoning omitted]",
  custom: "[provider content omitted]",
  "tool-call": "[tool call omitted]",
  "tool-result": "[tool result omitted]",
  "tool-approval-response": "[tool approval omitted]",
};

const DROPPED_FILE_TEXT = "[file omitted]";
const DROPPED_MEDIA_TEXT: Record<HistoryMediaKind, string> = {
  image: "[image omitted]",
  video: "[video omitted]",
  audio: "[audio omitted]",
  file: DROPPED_FILE_TEXT,
};

function droppedPartText(part: Exclude<HistoryPart, { readonly type: "text" }>): string {
  if (part.type !== "file") {
    return DROPPED_PART_TEXT[part.type];
  }
  const kind = mediaKindOf(part);
  return kind === null ? DROPPED_FILE_TEXT : DROPPED_MEDIA_TEXT[kind];
}

/** A row's parts as text: a system row's own string, every other row's parts rendered part by part. */
function rowPartsText(m: ChatHistoryMessage, parts: readonly HistoryPart[] | undefined): string {
  if (m.role === "system") {
    return m.content;
  }
  return (parts ?? m.content).map((c) => (c.type === "text" ? c.text : droppedPartText(c))).join("");
}

/**
 * One rendered row: a non-text part leaves the marker naming its own kind ({@link DROPPED_PART_TEXT}); the wire
 * `name` label is stamped into the text (seed frames carry no `name` field).
 *
 * `parts` defaults to the whole row and is narrowed by the seed builder, which lifts the parts that ride as
 * REAL SDK blocks out first and renders only what is left. An EMPTY render takes no name stamp: an
 * empty row is not a turn, and `Alice: ` is not a truer statement of that than an empty string is.
 */
function agentRowText(m: ChatHistoryMessage, parts?: readonly HistoryPart[]): string {
  const text = rowPartsText(m, parts);
  if (text.length === 0) {
    return "";
  }
  return m.name !== undefined && m.name.length > 0 ? `${m.name}: ${text}` : text;
}

// Lift the capability-kept `system` rows near the tail (depth-0 mid-conversation system injections — the chat
// engine emits them only when `turns.midConversationSystem`) off the history. On this backend the honest
// system-authority channel at the tail is the `UserPromptSubmit` hook, not a transcript row: the projection
// carries the extracted text as `tailSystem`, and the remaining history keeps a clean user prompt — the
// volatile injection never enters the recorded transcript, so the session↔seed comparator still matches next
// turn (resume, not reseed).
//
// NOT strictly tail-FINAL: the engine appends the group/CONTINUATION nudge as a trailing USER row AFTER
// the depth-0 system row, so the real shape is `[…canon…, system, user-nudge]` — a system row with a nudge tail
// AFTER it, not a tail-final run. A pure trailing-run scan misses it and leaves the reminder to fall bare into the
// prompt tail (unframed system-authority text reaching the model as user content + entering the transcript →
// reseed churn). So this scans for a contiguous SYSTEM run and lifts it even when NON-system (nudge) rows trail
// it; those trailing rows stay in `rows` (the nudge is a legitimate user turn — only the system row folds into
// the hook). A system run inside canon is NOT reachable here — the engine only ever emits depth-0 system
// at/after the last canon assistant, so the run found is always the injection band.
//
// THAT LAST CLAIM IS CAPABILITY-CONDITIONAL, and the condition holds on this wire. The engine can also
// emit a MID-ARRAY system row — a depth \> 0 system injection — gated on `turns.historySystemRows`, which no
// agent-sdk capability cell declares (only a live probe may flip one). This walk-back would lift a mid-array run
// out of position if one ever reached it, so a future cell declaring `historySystemRows` on this wire MUST come
// here first — the enforcer is the capability cell, and this is the coupling it protects.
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

/**
 * The turn label a history row announces itself with. TOTAL over `HistoryRole`, and that is the security
 * property, not a tidiness one: a partial record with a `?? "User"` default renders every tool RESULT as
 * `User: <tool output>` — promoting attacker-influenced bytes (a fetched page, a databank row, a search hit)
 * from DATA the model may reason about to an INSTRUCTION apparently authored by the human, which is the
 * confusion role separation exists to prevent. TOTAL, not defaulted, so the recurrence is a COMPILE
 * error: a new `HistoryRole` member with no label here fails `tsc` instead of silently inheriting the user's
 * voice (the §5.5 mapped-Record dispatch shape).
 *
 * The labels announce a SEED FRAME rather than a line in a flattened blob, so a label is no longer a boundary
 * anything could forge — but it is still the only thing that says whose voice a `user`-framed row speaks in.
 */
const AGENT_ROW_LABELS: Record<ChatHistoryMessage["role"], string> = { user: "User", assistant: "Assistant", system: "System", tool: "Tool result" };

/**
 * How each history role rides the SESSION SEED. TOTAL, and both facts are load-bearing: `frame` is the SDK frame
 * role (the seed vocabulary has exactly two — {@link AgentSeedTurn}), and `announce` says whether the frame's text
 * must carry its own label. A role with no native frame (`tool`, `system`) can only ride as a `user` frame, so it
 * MUST announce itself or it wears the human's voice — the role-confusion the label map above exists to stop. A
 * new `HistoryRole` member fails `tsc` here instead of silently inheriting `user`.
 *
 * `announce` governs the TEXT half only. A tool exchange that rides as real `tool_use`/`tool_result` blocks
 * needs no label at all — the wire carries the role — and {@link seedBlocksFor} stamps one only on what is
 * left as prose. The `tool` row's `user` frame is therefore the CARRIER of the blocks, not a claim about who
 * spoke.
 */
const AGENT_SEED_FRAMES: Record<ChatHistoryMessage["role"], { readonly frame: AgentSeedTurn["role"]; readonly announce: boolean }> = {
  user: { frame: "user", announce: false },
  assistant: { frame: "assistant", announce: false },
  system: { frame: "user", announce: true },
  tool: { frame: "user", announce: true },
};

// Split the history into the session seed + the prompt this turn queries with. TOTAL — every history reaches the
// SDK as frames plus one prompt, and there is no other agent-sdk turn shape.
//
// THIS IS THE STRUCTURAL ARM. The seed is not a nicety —
// `session/frames.ts::buildSeedFrames` emits ONE `SessionStoreEntry` per seed turn, so a turn boundary here is a
// JSON frame and content inside a frame cannot create another frame. A `tool` row therefore never forces a flat
// string: it rides as an ANNOUNCED `user` frame instead.
//
// THE TAIL IS THE TRAILING RUN OF `user` ROWS, never "everything after the last assistant". The two rules agree on
// every tool-free history (system rows near the tail are lifted by {@link extractTrailingSystemRows} first), and
// they differ exactly where it matters: a `tool` row after the last assistant would otherwise become the QUERY
// PROMPT — tool output handed to the model as the human's own message, the role confusion arriving by the other
// door. The tail carries NO host labels, so there is nothing in it for content to imitate.
//
// NO TAIL ⇒ THE HOST-AUTHORED {@link AGENT_CONTINUATION_PROMPT_STUB}, and the WHOLE history seeds. That case is
// live, not theoretical: a tool exchange leaves `[…, assistant, tool]` on a recursion's next request, and a turn
// whose verb appends no user row ends on an assistant. Rows keep their bytes here — they are separate frames, so
// no paragraph can collapse into another.
//
// AN EMPTY-TEXT ROW IS NOT A TURN and never becomes a frame: `message.content: [{type:"text", text:""}]` is a
// body the Anthropic wire rejects, which would fail every later turn on that lineage rather than this one.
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

/**
 * The tool-call ids whose exchange may ride the seed STRUCTURALLY — both halves present AND ADJACENT: a
 * `tool-call` part on an assistant row, answered by a `tool-result` with the same id in the tool run that
 * immediately follows it.
 *
 * THE ADJACENCY IS A FAIL-CLOSED RULE, not tidiness. The Anthropic wire requires every `tool_use` to be answered
 * by a `tool_result` in the very next message and refuses an orphan in either direction, so a seed that emits
 * half a pair is not a degraded turn — it is a 400 on EVERY later turn of that lineage. A history can arrive
 * half-paired for ordinary reasons (a context-window slide cuts between the call and its result, an assembly
 * materializes a recorded-but-unexecuted call), so the unpaired half degrades to announced text and the turn
 * still runs.
 *
 * PARSEABILITY IS PART OF THE SAME QUESTION. The wire's `tool_use.input` is an OBJECT, and a call whose
 * model-emitted arguments did not parse to one carries the raw string or another JSON value, which cannot become a
 * valid `tool_use` — and the decision has to be made HERE, with the pair, or the frame builder would drop one half of
 * a pair this function had already blessed and mint the orphan itself. A non-object call and its pair degrade to
 * announced text the model receives.
 */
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

/** The tool-call ids answered by the run of `tool` rows IMMEDIATELY following `index` — the only place the wire
 *  accepts an answer, so a result further down the transcript does not count as one. */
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

/** Is this part riding as a REAL SDK block rather than as announced text? Only a tool part, and only when its
 *  other half is present and adjacent ({@link pairedToolCallIds}). */
function ridesAsBlock(part: HistoryPart, paired: ReadonlySet<string>): part is Extract<AgentSeedBlock, { type: "tool-call" | "tool-result" }> {
  return (part.type === "tool-call" || part.type === "tool-result") && paired.has(part.toolCallId);
}

/**
 * One history row's seed blocks: the rendered text (label- and name-stamped) FIRST, then the structural tool
 * blocks in their own order — the shape a tool loop actually produces (`[text?, tool-call…]` on the assistant
 * row, `[tool-result]` on each tool row).
 *
 * A STRUCTURAL BLOCK TAKES NO LABEL, and that is the point of the arm: `Tool result:` is a host claim the model
 * has to believe, where a `tool_result` block is a role the wire itself carries. The label survives for
 * everything that still rides as text — a degraded pair, a system row — so nothing ever wears the human's voice
 * by default.
 */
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

/**
 * The seed: one turn per history row, EXCEPT that a contiguous run of `tool` rows folds into ONE `user` turn. The
 * fold is required by the same wire rule the pairing check serves — every `tool_result` answering one assistant
 * message must ride in a SINGLE following user message, and a tool loop emits one `tool` row per executed call,
 * so a row-per-turn seed would split a two-call batch across two user messages and 400.
 *
 * A row that renders to nothing contributes NO frame: `content: [{type:"text", text:""}]` is a body the Anthropic
 * wire rejects, and an empty frame is not a turn anyone took.
 */
function seedTurnsFor(rows: readonly ChatHistoryMessage[]): AgentSeedTurn[] {
  const paired = pairedToolCallIds(rows);
  const seed: AgentSeedTurn[] = [];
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
        seed.push({ role: AGENT_SEED_FRAMES.tool.frame, content: run.content });
      }
      i = run.next;
      continue;
    }
    const content = seedBlocksFor(row, paired);
    if (content.length > 0) {
      seed.push({ role: AGENT_SEED_FRAMES[row.role].frame, content });
    }
    i += 1;
  }
  return seed;
}

/** The blocks of the whole contiguous `tool` run starting at `start`, plus the index after it. */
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

/**
 * The caller's executable tools as the in-process MCP server this backend mounts. Each handler hands ONE call to
 * the caller's `execute` and maps its outcome onto the MCP `CallToolResult`; the caller decides everything that
 * happens after a call (validation, permission, the record it keeps).
 *
 * THE CALL ID IS SYNTHESIZED HERE, because only this backend lacks one: the SDK owns the loop and does not hand a
 * provider tool-call id to a wrapped handler. The id is a stable per-server ordinal (`mcp_<name>_<n>`, counted
 * across every tool on the server), minted once per mount so a turn's records are distinguishable; nothing reads
 * it beyond the record.
 */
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
 * The neutral turn → this backend's request arm. Trailing depth-0 system rows are lifted out of the transcript
 * ({@link extractTrailingSystemRows}) into `tailSystem`, because the SDK delivers mid-conversation system
 * authority through the `UserPromptSubmit` hook rather than as history rows; the system prompt keeps only the
 * system-region halves. The history then splits into
 * seed frames + a prompt ({@link splitAgentHistory}); the executable tools mount as an MCP server
 * ({@link mountToolOffer}) with the offer's round ceiling; the terminal tools ride their own channel, which the
 * runner mounts deny-on-use (`terminal-tools.ts`). Every other stated field rides, so the runner carries it or names
 * its drop (`backends/wire/chat-request-witness.ts`); `reasoningTags` stays behind, because the engine's post-hoc pass
 * splits this wire's reply.
 */
export function toAgentSdkChatRequest(input: ChatTurnInput): AgentSdkChatRequest {
  const extract = extractTrailingSystemRows(input.history);
  const split = splitAgentHistory(extract.rows);
  const offer = input.tools?.offer;
  const terminal = input.tools?.terminal;
  return {
    api: "agent-sdk",
    // The WHOLE resolved connection rides the request (§8.4-3): provider row, credential, folded features,
    // extras and capability — the runtime picks the wire off it; nothing here re-derives a routing fact.
    connection: input.connection,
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
    // The TERMINAL channel (D112 R1): the runner mounts these as its own deny-on-use MCP server and hands the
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
