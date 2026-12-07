// Seed-frame synthesis + the reseed-when-stale comparator. Synthesizes SDK SessionStore frames from plain
// canon (role + text) so a fresh session resumes coherently; bare frames get SDK-rejected, the full
// metadata bundle resumes. Ids + timestamps derive from sessionId + frame index (never randomUUID/Date.now).

import { createHash } from "node:crypto";
import type { SessionStoreEntry } from "@anthropic-ai/claude-agent-sdk";
import { isPlainObject } from "@orb/kit/guards";
import type { ChatId, UserConnectionId } from "@orb/kit/ids";
import type { MessageRole } from "@orb/kit/message-role";
import { z } from "zod";
import type { AgentSdkSessionId, AgentSdkSessionTotals, AgentSeedBlock } from "#contract";
import { AGENT_PROMPT_TAIL_JOINER, agentSdkSessionIdSchema, toolResultText } from "#contract";
import type { SeedTurn } from "#src/contract/agent-sdk-backend.ts";
import { EMPTY_TOOL_RESULT_COPY, GREETING_USER_COPY } from "../seed-copy.ts";

// Session-only stub, never persisted to canon: a greeting has no preceding user turn, but a session must
// start user-first to resume cleanly.
const GREETING_USER_STUB = GREETING_USER_COPY;

const SEED_VERSION = "2.0.0";
const SEED_CWD = "/";
// The SDK needs only a present, monotonically ordered ISO timestamp per frame — not real wall-clock time.
const SEED_TS_BASE_MS = 1_704_067_200_000; // 2024-01-01T00:00:00.000Z
const SEED_TS_STEP_MS = 1000;
const SEED_FALLBACK_MODEL = "claude";

const HEX_8 = 8;
const HEX_12 = 12;
const HEX_13 = 13;
const HEX_16 = 16;
const HEX_17 = 17;
const HEX_20 = 20;
const HEX_32 = 32;

function deterministicId(seed: string): string {
  const h = createHash("sha256").update(seed).digest("hex");
  return `${h.slice(0, HEX_8)}-${h.slice(HEX_8, HEX_12)}-4${h.slice(HEX_13, HEX_16)}-8${h.slice(HEX_17, HEX_20)}-${h.slice(HEX_20, HEX_32)}`;
}

export function toSeedTurns(canon: readonly { role: MessageRole; content: readonly AgentSeedBlock[]; model?: string | null }[]): SeedTurn[] {
  const kept: SeedTurn[] = [];
  for (const m of canon) {
    if (m.role === "user" || m.role === "assistant") {
      kept.push({ role: m.role, content: m.content, model: m.model ?? null });
    }
  }
  if (kept.length === 0) {
    return [];
  }
  return kept[0]?.role === "assistant" ? [{ role: "user", content: [{ type: "text", text: GREETING_USER_STUB }] }, ...kept] : kept;
}

/** One seed block as the SDK spells it: the producer ({@link toSdkBlock}) returns it and the projection
 *  ({@link blockText}, {@link frameBlockSchema}) reads the same keys, so a key renamed on one side fails `tsc` on the other. */
type SdkSeedBlock =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "tool_use"; readonly id: string; readonly name: string; readonly input: Record<string, unknown> }
  | { readonly type: "tool_result"; readonly ["tool_use_id"]: string; readonly content: string; readonly ["is_error"]?: true };

type SdkSeedBlockKey = SdkSeedBlock extends infer Block ? (Block extends unknown ? keyof Block : never) : never;

interface FrameArgs {
  readonly turn: SeedTurn;
  readonly index: number;
  readonly sessionId: AgentSdkSessionId;
  readonly parentUuid: string | null;
  readonly common: Record<string, unknown>;
}

/** A tool result with no bytes still has to be a VALID block: the wire rejects an empty content body, and the
 *  honest stand-in is a host marker saying the tool returned nothing — never a fabricated result. */
const EMPTY_TOOL_RESULT = EMPTY_TOOL_RESULT_COPY;

/**
 * One seed block in the SDK's own spelling. The Anthropic vocabulary (`tool_use` / `tool_result`, `input`,
 * `tool_use_id`) is minted HERE and nowhere else — the contract's {@link AgentSeedBlock} stays in the
 * transcript's vocabulary, and this backend internalizes its own wire quirks (Tier-3b).
 *
 * An if-chain rather than a `switch` (biome's type service calls every case of a switch over a derived union
 * unreachable), closed by the tool-result arm's PARAMETER TYPE rather than a `never` sink: after the two
 * earlier returns `block` narrows to exactly {@link toSdkToolResult}'s member, so a new `AgentSeedBlock`
 * member fails `tsc` at that call — and no arm re-compares a discriminant tsc has already decided, which is
 * what eslint's `no-unnecessary-condition` reds on a third `if`.
 *
 * `input` MUST be a JSON object on the wire, and a call whose model-emitted arguments did not parse to one carries
 * something else. Such a call never reaches here — the seam that decides a pair is structural refuses it there,
 * WITH its `tool_result` half, so nothing is orphaned — and if one ever did, an empty input keeps the PAIR valid: a
 * dropped block would leave a `tool_result` answering nothing, which is a hard wire refusal for every later turn on
 * that lineage, where a lost argument blob costs one turn's fidelity. Narrowed by a guard, not a schema: a zod object
 * or record copies the value and drops an own `__proto__` key, so the wire would no longer carry what the model sent.
 */
function toSdkBlock(block: AgentSeedBlock): SdkSeedBlock {
  if (block.type === "text") {
    return { type: "text", text: block.text };
  }
  if (block.type === "tool-call") {
    return { type: "tool_use", id: block.toolCallId, name: block.toolName, input: isPlainObject(block.input) ? block.input : {} };
  }
  return toSdkToolResult(block);
}

/** The tool-result arm, typed on its member: this parameter IS the exhaustiveness pin (see {@link toSdkBlock}). */
function toSdkToolResult(block: Extract<AgentSeedBlock, { type: "tool-result" }>): SdkSeedBlock {
  const content = toolResultText(block);
  return {
    type: "tool_result",
    tool_use_id: block.toolCallId,
    content: content.length > 0 ? content : EMPTY_TOOL_RESULT,
    ...(block.output.type === "error-text" ? { is_error: true } : {}),
  };
}

/** A turn's SDK content blocks — TOTAL: every seed block mints one, so a seed's pairing survives the mapping. */
function toSdkBlocks(content: readonly AgentSeedBlock[]): SdkSeedBlock[] {
  return content.map(toSdkBlock);
}

function buildFrame(args: FrameArgs): SessionStoreEntry {
  const { turn, index, sessionId, parentUuid, common } = args;
  const uuid = deterministicId(`${sessionId}:frame:${index}`);
  const timestamp = new Date(SEED_TS_BASE_MS + index * SEED_TS_STEP_MS).toISOString();
  const content = toSdkBlocks(turn.content);
  if (turn.role === "user") {
    return {
      type: "user",
      uuid,
      parentUuid,
      promptId: deterministicId(`${sessionId}:prompt:${index}`),
      timestamp,
      ...common,
      message: { role: "user", content },
    };
  }
  return {
    type: "assistant",
    uuid,
    parentUuid,
    requestId: `req_seed_${index}`,
    timestamp,
    ...common,
    message: {
      role: "assistant",
      model: turn.model ?? SEED_FALLBACK_MODEL,
      id: `msg_seed_${index}`,
      type: "message",
      content,
      stop_reason: "end_turn",
    },
  };
}

// sessionId must be a valid uuidv4 — the SDK rejects arbitrary resume ids.
export function buildSeedFrames(canon: readonly SeedTurn[], sessionId: AgentSdkSessionId): SessionStoreEntry[] {
  const common = {
    isSidechain: false,
    cwd: SEED_CWD,
    version: SEED_VERSION,
    sessionId,
    userType: "external",
  };
  const frames: SessionStoreEntry[] = [];
  let parentUuid: string | null = null;
  canon.forEach((turn, index) => {
    const frame = buildFrame({ turn, index, sessionId, parentUuid, common });
    frames.push(frame);
    parentUuid = typeof frame.uuid === "string" ? frame.uuid : null;
  });
  return frames;
}

/**
 * The comparison projection for ONE stored block. Text projects to its bytes; a tool block projects to a
 * NUL-prefixed identity marker naming the exchange it belongs to.
 *
 * WHY A MARKER AND NOT A FILTER: the comparators below decide resume-vs-reseed by comparing projected text. A
 * `tool_result` that projected to nothing would make a seeded tool exchange and a session that never held one
 * compare EQUAL, so the frames we wrote would fail to match themselves the moment a run held only tool blocks.
 * The marker restores identity without needing the payload: a tool id is minted once per call and recorded with
 * it, so the id IS the exchange's identity, and a NUL cannot occur in transcript text, so no content can forge a
 * marker.
 *
 * Thinking blocks stay excluded on purpose (they are not transcript identity).
 */
const TOOL_USE_MARK = "\u0000tool_use:";
const TOOL_RESULT_MARK = "\u0000tool_result:";

// A stored frame's message: our synthesized block arrays and the SDK's own appended frames, whose content may be a
// plain string. Only the fields the projection reads are kept.
const frameBlockSchema = z
  .object({ type: z.string().optional(), text: z.string().optional(), id: z.string().optional(), tool_use_id: z.string().optional() } satisfies Partial<
    Record<SdkSeedBlockKey, z.ZodType>
  >)
  .strip();
const frameMessageSchema = z.object({ content: z.union([z.string(), z.array(frameBlockSchema)]).optional() }).strip();

function blockText(block: z.infer<typeof frameBlockSchema>): string {
  if (block.type === "text") {
    return block.text ?? "";
  }
  if (block.type === "tool_use") {
    return `${TOOL_USE_MARK}${block.id ?? ""}`;
  }
  if (block.type === "tool_result") {
    return `${TOOL_RESULT_MARK}${block.tool_use_id ?? ""}`;
  }
  return "";
}

// A frame whose message does not parse projects to nothing, as a frame with no content does.
function frameText(entry: SessionStoreEntry): string {
  const parsed = frameMessageSchema.safeParse(entry["message"]);
  const content = parsed.success ? parsed.data.content : undefined;
  if (typeof content === "string") {
    return content;
  }
  return content === undefined ? "" : content.map(blockText).join("");
}

/** The SEED side of the same projection — routed through {@link toSdkBlocks} so both sides of every comparator
 *  read the identical bytes, including the empty-result and unparseable-argument degrades. */
function seedTurnText(turn: SeedTurn): string {
  return toSdkBlocks(turn.content).map(blockText).join("");
}

interface TranscriptRun {
  readonly role: Exclude<MessageRole, "system">;
  readonly text: string;
}

// Consecutive same-role rows fold into one run — robust to the SDK splitting one assistant reply across
// several stored frames, and to a multi-row prompt tail stored as one joined user frame.
function mergeRuns(rows: readonly { role: Exclude<MessageRole, "system">; text: string }[]): TranscriptRun[] {
  const runs: { role: Exclude<MessageRole, "system">; parts: string[] }[] = [];
  for (const row of rows) {
    const last = runs.at(-1);
    if (last !== undefined && last.role === row.role) {
      last.parts.push(row.text);
    } else {
      runs.push({ role: row.role, parts: [row.text] });
    }
  }
  return runs.map((r) => ({
    role: r.role,
    // Trimmed: the runner trims the reply before canon, but the session's mirrored frame keeps raw trailing whitespace.
    text: r.parts
      .filter((p) => p.length > 0)
      .join(r.role === "user" ? AGENT_PROMPT_TAIL_JOINER : "")
      .trim(),
  }));
}

function entryRow(entry: SessionStoreEntry): { role: Exclude<MessageRole, "system">; text: string } | null {
  const kind = entry.type;
  if (kind !== "user" && kind !== "assistant") {
    return null;
  }
  if (entry["isMeta"] === true) {
    return null;
  }
  return { role: kind, text: frameText(entry) };
}

function sessionRuns(entries: readonly SessionStoreEntry[]): TranscriptRun[] {
  const rows: { role: Exclude<MessageRole, "system">; text: string }[] = [];
  for (const entry of entries) {
    const row = entryRow(entry);
    if (row !== null) {
      rows.push(row);
    }
  }
  return mergeRuns(rows);
}

// The resume gate: exact match required — a session holding MORE than the seed (e.g. a swipe's rejected reply) must NOT be resumed.
export function sessionMatchesSeed(entries: readonly SessionStoreEntry[], seed: readonly SeedTurn[]): boolean {
  const stored = sessionRuns(entries);
  const seedR = mergeRuns(seed.map((t) => ({ role: t.role, text: seedTurnText(t) })));
  if (stored.length !== seedR.length) {
    return false;
  }
  return stored.every((run, i) => {
    const other = seedR[i];
    return other !== undefined && run.role === other.role && run.text === other.text;
  });
}

// Is the seed a leading prefix of the stored transcript (exact match, or the seed plus turns the SDK
// appended live)? The re-adoption gate: after a turn runs the subprocess appends its own frames, so a
// swipe-back finds the lineage grown past the pre-turn seed — an exact-only compare would false-diverge and re-fork.
export function sessionContainsSeedPrefix(entries: readonly SessionStoreEntry[], seed: readonly SeedTurn[]): boolean {
  const stored = sessionRuns(entries);
  const seedR = mergeRuns(seed.map((t) => ({ role: t.role, text: seedTurnText(t) })));
  if (seedR.length === 0 || stored.length < seedR.length) {
    return false;
  }
  return seedR.every((run, i) => {
    const other = stored[i];
    return other !== undefined && run.role === other.role && run.text === other.text;
  });
}

// A branch shares a non-trivial common prefix then diverges (swipe/edit), vs. an unrelated/window-slid
// transcript sharing nothing. "Non-trivial" = at least one fully-equal leading role-run in common.
export function isBranchDivergence(entries: readonly SessionStoreEntry[], seed: readonly SeedTurn[]): boolean {
  const stored = sessionRuns(entries);
  const seedR = mergeRuns(seed.map((t) => ({ role: t.role, text: seedTurnText(t) })));
  const limit = Math.min(stored.length, seedR.length);
  let shared = 0;
  for (let i = 0; i < limit; i++) {
    const a = stored[i];
    const b = seedR[i];
    if (a === undefined || b === undefined || a.role !== b.role || a.text !== b.text) {
      break;
    }
    shared += 1;
  }
  return shared >= 1;
}

export function seedSessionId(chatId: ChatId, connectionId: UserConnectionId, seed: readonly SeedTurn[], salt = 0): AgentSdkSessionId {
  return agentSdkSessionIdSchema.parse(deterministicId(`${chatId}\u0000${connectionId}\u0000${salt}\u0000${seedBody(seed)}`));
}

/** The content-addressing body the lineage id folds: role + the SAME projection the
 *  comparators use, so an id and a match verdict can never disagree about what a seed IS. */
function seedBody(seed: readonly SeedTurn[]): string {
  return seed.map((t) => `${t.role}\u0001${seedTurnText(t)}`).join("\u0002");
}

// The runtime writes a `cost-state` entry into the transcript after each turn and, on resume, continues the
// next result's `modelUsage` and `total_cost_usd` from the latest one for that session.
const COST_STATE_ENTRY = "cost-state";
const costStateEntrySchema = z
  .object({
    type: z.literal(COST_STATE_ENTRY),
    sessionId: agentSdkSessionIdSchema,
    modelUsage: z.record(
      z.string(),
      z.object({ costUSD: z.number(), webSearchRequests: z.number(), inputTokens: z.number().optional(), outputTokens: z.number().optional() }).strip(),
    ),
  })
  .strip();

/** No saved spend: a seeded or forked transcript, and every fresh session. */
export const NO_SAVED_TOTALS: AgentSdkSessionTotals = { costUsd: 0, webSearchRequests: 0, models: {} };

/** The spend totals the transcript saved for `sessionId`, which the runtime carries into the next result.
 *  Null when a `cost-state` entry for the session is present but unreadable: the turn's own spend is then
 *  unknowable, never the session total. */
export function savedSessionTotals(entries: readonly SessionStoreEntry[], sessionId: AgentSdkSessionId): AgentSdkSessionTotals | null {
  let totals: AgentSdkSessionTotals | null = NO_SAVED_TOTALS;
  for (const entry of entries) {
    if (entry.type !== COST_STATE_ENTRY || entry["sessionId"] !== sessionId) {
      continue;
    }
    const parsed = costStateEntrySchema.safeParse(entry);
    totals = parsed.success ? totalsOf(parsed.data.modelUsage) : null;
  }
  return totals;
}

function totalsOf(modelUsage: z.infer<typeof costStateEntrySchema>["modelUsage"]): AgentSdkSessionTotals {
  const entries = Object.entries(modelUsage);
  return {
    costUsd: entries.reduce((sum, [, usage]) => sum + usage.costUSD, 0),
    webSearchRequests: entries.reduce((sum, [, usage]) => sum + usage.webSearchRequests, 0),
    models: Object.fromEntries(
      entries.map(([model, usage]) => [model, { costUsd: usage.costUSD, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens }]),
    ),
  };
}
