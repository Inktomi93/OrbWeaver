// Seed-frame synthesis + the reseed-when-stale comparator. Synthesizes SDK SessionStore frames from plain
// canon (role + text) so a fresh session resumes coherently; bare frames get SDK-rejected, the full
// metadata bundle resumes. Ids + timestamps derive from sessionId + frame index (never randomUUID/Date.now).

import { createHash } from "node:crypto";
import type { SessionStoreEntry } from "@anthropic-ai/claude-agent-sdk";
import { isPlainObject } from "@orb/kit/guards";
import type { ChatId, UserConnectionId } from "@orb/kit/ids";
import type { MessageRole } from "@orb/kit/message-role";
import { z } from "zod";
import type { AgentSdkSessionId, AgentSdkSessionTotals, AgentSeedBlock, AgentSeedTurn, AnthImageBlock } from "#contract";
import { AGENT_PROMPT_TAIL_JOINER, agentSdkSessionIdSchema, toolResultText } from "#contract";
import type { AnthropicCacheDirective } from "#src/contract/wire.ts";
import { EMPTY_TOOL_RESULT_COPY, GREETING_USER_COPY } from "../seed-copy.ts";

// Session-only stub, never persisted to canon: a greeting has no preceding user turn, but a session must
// start user-first to resume cleanly.
const GREETING_USER_STUB = GREETING_USER_COPY;

const SEED_VERSION = "2.0.0";
const SEED_CWD = "/";
// The SDK needs only a present, monotonically ordered ISO timestamp per frame — not real wall-clock time.
const SEED_TS_BASE_MS = 1_704_067_200_000; // 2024-01-01T00:00:00.000Z
const SEED_TS_STEP_MS = 1000;
// A seeded assistant frame is session-only and no history row carries a model, so every one claims this stand-in; the
// comparators read role and text only.
const SEED_MODEL = "claude";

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

export function toSeedTurns(canon: readonly AgentSeedTurn[]): AgentSeedTurn[] {
  const kept: AgentSeedTurn[] = [...canon];
  if (kept.length === 0) {
    return [];
  }
  return kept[0]?.role === "assistant" ? [{ role: "user", content: [{ type: "text", text: GREETING_USER_STUB }] }, ...kept] : kept;
}

// One seed block as the SDK spells it: the producer (`toSdkBlock`) returns it and the projection
// (`blockText`, `frameBlockSchema`) reads the same keys, so a key renamed on one side fails `tsc` on the other.
type SdkSeedBlock =
  | { readonly type: "text"; readonly text: string }
  | AnthImageBlock
  | { readonly type: "tool_use"; readonly id: string; readonly name: string; readonly input: Record<string, unknown> }
  | { readonly type: "tool_result"; readonly ["tool_use_id"]: string; readonly content: string; readonly ["is_error"]?: true };

type SdkSeedBlockKey = SdkSeedBlock extends infer Block ? (Block extends unknown ? keyof Block : never) : never;

interface FrameArgs {
  readonly turn: AgentSeedTurn;
  readonly index: number;
  readonly sessionId: AgentSdkSessionId;
  readonly parentUuid: string | null;
  readonly common: Record<string, unknown>;
}

// A tool result with no bytes still has to be a valid block: the wire rejects an empty content body, and the
// honest stand-in is a host marker saying the tool returned nothing, never a fabricated result.
const EMPTY_TOOL_RESULT = EMPTY_TOOL_RESULT_COPY;

// One seed block in the SDK's own spelling. The Anthropic vocabulary (`tool_use` / `tool_result`, `input`,
// `tool_use_id`) is minted here and nowhere else; the contract's `AgentSeedBlock` stays in the transcript's vocabulary.
//
// An image block is already in the SDK's spelling.
//
// `input` must be a JSON object on the wire. A call whose arguments did not parse to one never reaches here: the
// pairing seam in `../turn-input.ts` refuses it with its `tool_result` half. If one did, an empty input keeps the pair
// valid, where a dropped block would leave a `tool_result` answering nothing, a hard wire refusal for every later turn on
// that lineage. Narrowed by a guard, not a schema: a zod object or record copies the value and drops an own `__proto__`
// key, so the wire would no longer carry what the model sent.
function toSdkBlock(block: AgentSeedBlock): SdkSeedBlock {
  switch (block.type) {
    case "text":
      return { type: "text", text: block.text };
    case "image":
      return block;
    case "tool-call":
      return { type: "tool_use", id: block.toolCallId, name: block.toolName, input: isPlainObject(block.input) ? block.input : {} };
    case "tool-result":
      return toSdkToolResult(block);
    default:
      return block satisfies never;
  }
}

function toSdkToolResult(block: Extract<AgentSeedBlock, { type: "tool-result" }>): SdkSeedBlock {
  const content = toolResultText(block);
  return {
    type: "tool_result",
    tool_use_id: block.toolCallId,
    content: content.length > 0 ? content : EMPTY_TOOL_RESULT,
    ...(block.output.type === "error-text" ? { is_error: true } : {}),
  };
}

// A turn's SDK content blocks — TOTAL: every seed block mints one, so a seed's pairing survives the mapping.
function toSdkBlocks(content: readonly AgentSeedBlock[]): SdkSeedBlock[] {
  return content.map(toSdkBlock);
}

function buildFrame(args: FrameArgs): SessionStoreEntry {
  const { turn, index, sessionId, parentUuid, common } = args;
  const uuid = deterministicId(`${sessionId}:frame:${index}`);
  const timestamp = new Date(SEED_TS_BASE_MS + index * SEED_TS_STEP_MS).toISOString();
  const content = toSdkBlocks(turn.content);
  switch (turn.role) {
    case "user":
      return {
        type: "user",
        uuid,
        parentUuid,
        promptId: deterministicId(`${sessionId}:prompt:${index}`),
        timestamp,
        ...common,
        message: { role: "user", content },
      };
    case "assistant":
      return {
        type: "assistant",
        uuid,
        parentUuid,
        requestId: `req_seed_${index}`,
        timestamp,
        ...common,
        message: {
          role: "assistant",
          model: SEED_MODEL,
          id: `msg_seed_${index}`,
          type: "message",
          content,
          stop_reason: "end_turn",
        },
      };
    case "system": {
      // The runtime replays a rendered attachment as its own `system` message where the chain places it, inside a
      // `<system-reminder>` wrapper it always adds. The role floor kept this row only after a user turn: in any other
      // slot the runtime moves the message to the tail, and the Messages API refuses it there.
      const text = seedTurnText(turn);
      return {
        type: "attachment",
        uuid,
        parentUuid,
        timestamp,
        ...common,
        attachment: { type: ORB_NOTE_ATTACHMENT, text },
        rendered: [{ content: text }],
        renderedRole: RENDERED_SYSTEM_ROLE,
      };
    }
    default: {
      const exhausted: never = turn.role;
      throw new Error(`unhandled seed role ${JSON.stringify(exhausted)}`);
    }
  }
}

// sessionId must be a valid uuidv4 — the SDK rejects arbitrary resume ids.
/** The attachment kind an Orbweaver-authored system row rides as; every other rendered attachment is the runtime's own. */
export const ORB_NOTE_ATTACHMENT = "orbweaver_note";
// The role the runtime replays a rendered attachment in as its own mid-conversation system message.
const RENDERED_SYSTEM_ROLE = "system";

/** The runtime's host-context attachment kinds: the environment, model and date reminders. A seed may carry them, and
 *  the spawn plugin (`../runtime-plugin.ts`) leaves them out of every request. Any other kind the runtime writes, or may
 *  write later, stays in its own session. */
export const RUNTIME_CONTEXT_KINDS = ["environment", "model", "date"] as const;
export type RuntimeContextKind = (typeof RUNTIME_CONTEXT_KINDS)[number];

/** A runtime context attachment and its kind. */
export interface RuntimeContextEntry {
  readonly kind: RuntimeContextKind;
  readonly entry: SessionStoreEntry;
}

// The runtime's transcript entry for one whole context attachment it replays from its stored render as a system
// message. A whole attachment has no `changes` key; an update that amends one does. An entry the runtime could not
// render carries no `rendered`, and one it renders in the user role says so: neither replays as a system message.
const runtimeContextEntrySchema = z
  .object({
    type: z.literal("attachment"),
    renderedRole: z.literal(RENDERED_SYSTEM_ROLE),
    rendered: z.array(z.looseObject({})),
    attachment: z.object({ type: z.enum(RUNTIME_CONTEXT_KINDS), changes: z.never().optional() }).strip(),
  })
  .strip();

/**
 * The runtime's own whole context attachments in `entries`, of the kinds {@link RUNTIME_CONTEXT_KINDS} names, that it
 * renders as a system message. An update that carries `changes` is left out: it amends a whole entry and means nothing
 * alone.
 */
export function runtimeContextOf(entries: readonly SessionStoreEntry[]): RuntimeContextEntry[] {
  return entries.flatMap((entry) => {
    const parsed = runtimeContextEntrySchema.safeParse(entry);
    return parsed.success ? [{ kind: parsed.data.attachment.type, entry }] : [];
  });
}

/**
 * The transcript a seed becomes: one frame per turn, and `context` (the runtime's own context attachments, from
 * {@link runtimeContextOf}) chained right after the first frame. The runtime appends those reminders to a session that
 * lacks them, after the newest prompt, below every cache marker; a seed that already holds them at one fixed position
 * keeps them inside every cached prefix, and the runtime sends no second copy while its snapshot is unchanged.
 */
export function buildSeedFrames(
  canon: readonly AgentSeedTurn[],
  sessionId: AgentSdkSessionId,
  context: readonly SessionStoreEntry[] = [],
): SessionStoreEntry[] {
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
    if (index === 0) {
      context.forEach((entry, at) => {
        const uuid = deterministicId(`${sessionId}:context:${at}`);
        frames.push({ ...entry, uuid, parentUuid, sessionId, ...(frame.timestamp === undefined ? {} : { timestamp: frame.timestamp }) });
        parentUuid = uuid;
      });
    }
  });
  return frames;
}

// A tool block projects to a NUL-prefixed marker naming its exchange. A NUL cannot occur in transcript text, so no
// content can forge one.
const TOOL_USE_MARK = "\u0000tool_use:";
const TOOL_RESULT_MARK = "\u0000tool_result:";
// An image block projects to a marker of its presence, never its bytes: the runtime may re-encode a prompt image before
// it records it, and a byte compare would then reseed every turn after a picture.
const IMAGE_MARK = "\u0000image";

// A stored frame's message: our synthesized block arrays and the SDK's own appended frames, whose content may be a
// plain string. Only the fields the projection reads are kept.
const frameBlockSchema = z
  .object({ type: z.string().optional(), text: z.string().optional(), id: z.string().optional(), tool_use_id: z.string().optional() } satisfies Partial<
    Record<SdkSeedBlockKey, z.ZodType>
  >)
  .strip();
const frameMessageSchema = z.object({ content: z.union([z.string(), z.array(frameBlockSchema)]).optional() }).strip();

// The comparison projection of one stored block: text projects to its bytes, a tool block to its marker, and thinking
// blocks stay excluded (they are not transcript identity). A marker, not a filter: the comparators below decide
// resume-vs-reseed by comparing projected text, and a `tool_result` that projected to nothing would make a seeded tool
// exchange compare equal to a session that never held one. The tool id is minted once per call, so it identifies the
// exchange without the payload.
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
  return block.type === "image" ? IMAGE_MARK : "";
}

// The attachment an Orbweaver system row seeds as: its text is the seed turn's own projection, so both sides of a
// comparator read the same bytes.
const orbNoteSchema = z.object({ type: z.literal(ORB_NOTE_ATTACHMENT), text: z.string() }).strip();

// A frame whose message does not parse projects to nothing, as a frame with no content does.
function frameText(entry: SessionStoreEntry): string {
  const parsed = frameMessageSchema.safeParse(entry["message"]);
  const content = parsed.success ? parsed.data.content : undefined;
  if (typeof content === "string") {
    return content;
  }
  return content === undefined ? "" : content.map(blockText).join("");
}

// The SEED side of the same projection — routed through `toSdkBlocks` so both sides of every comparator
// read the identical bytes, including the empty-result and unparseable-argument degrades.
function seedTurnText(turn: AgentSeedTurn): string {
  return toSdkBlocks(turn.content).map(blockText).join("");
}

interface TranscriptRun {
  readonly role: MessageRole;
  readonly text: string;
}

// One projection for both sides of every comparator: consecutive same-role frames are one run. The SDK splits one
// assistant reply across frames when it appends it live, and a same-role pair the role-floor step keeps apart is two
// frames that the next turn's seed states as two rows, so neither side's frame boundaries are identity.
function foldRuns(rows: readonly TranscriptRun[]): TranscriptRun[] {
  const folded: { readonly role: TranscriptRun["role"]; readonly parts: string[] }[] = [];
  for (const row of rows) {
    const last = folded.at(-1);
    if (last?.role === row.role) {
      last.parts.push(row.text);
    } else {
      folded.push({ role: row.role, parts: [row.text] });
    }
  }
  // Trimmed: the runner trims the reply before canon, but the session's mirrored frame keeps raw trailing whitespace.
  return folded.map(({ role, parts }) => ({
    role,
    text: parts
      .filter((part) => part.length > 0)
      .join(role === "assistant" ? "" : AGENT_PROMPT_TAIL_JOINER)
      .trim(),
  }));
}

function seedRuns(seed: readonly AgentSeedTurn[]): TranscriptRun[] {
  return foldRuns(seed.map((turn) => ({ role: turn.role, text: seedTurnText(turn) })));
}

// A transcript entry as the comparators read it. An Orbweaver note is a `system` run, so an edited note re-seeds; the
// runtime's own attachments (its context reminders) are not the chat's and stay out.
function entryRow(entry: SessionStoreEntry): TranscriptRun | null {
  const kind = entry.type;
  if (kind === "attachment") {
    const note = orbNoteSchema.safeParse(entry["attachment"]);
    return note.success ? { role: "system", text: note.data.text.trim() } : null;
  }
  if (kind !== "user" && kind !== "assistant") {
    return null;
  }
  if (entry["isMeta"] === true) {
    return null;
  }
  return { role: kind, text: frameText(entry) };
}

function sessionRuns(entries: readonly SessionStoreEntry[]): TranscriptRun[] {
  return foldRuns(entries.flatMap((entry) => entryRow(entry) ?? []));
}

function sameRun(a: TranscriptRun | undefined, b: TranscriptRun | undefined): boolean {
  return a !== undefined && b !== undefined && a.role === b.role && a.text === b.text;
}

// How many leading runs the stored transcript shares with the seed, beside both lengths.
function sharedLeadingRuns(entries: readonly SessionStoreEntry[], seed: readonly AgentSeedTurn[]): { shared: number; stored: number; seeded: number } {
  const stored = sessionRuns(entries);
  const seeded = seedRuns(seed);
  let shared = 0;
  while (shared < Math.min(stored.length, seeded.length) && sameRun(stored[shared], seeded[shared])) {
    shared += 1;
  }
  return { shared, stored: stored.length, seeded: seeded.length };
}

/** The seed run the request's pinned turn closes (`toSeedTurns`'s turns), or null when no turn is pinned. The pinned
 *  turn is the newest row of its role group, so it is the last turn of its run. */
export function pinnedRunOf(seed: readonly AgentSeedTurn[]): number | null {
  const at = seed.findIndex((turn) => turn.cachePin === true);
  return at === -1 ? null : seedRuns(seed.slice(0, at + 1)).length - 1;
}

// The wire key a caller's breakpoint rides on a Messages content block. The runtime sends a block's key as written and
// never caps the request's count, so the transcript must hold none but this turn's.
const CACHE_CONTROL_KEY = "cache_control";
// The block kinds the Messages API takes a breakpoint on; a thinking block takes none.
const MARKABLE_BLOCKS: ReadonlySet<string> = new Set(["text", "image", "document", "tool_use", "tool_result"]);

// The message with every block's breakpoint removed, and with `directive` on its last markable block when one is given.
// A string body is one text block on the wire, so a marked one is spelled as that block.
function markedMessage(message: unknown, directive: AnthropicCacheDirective | null): { readonly message: unknown; readonly marked: boolean } {
  if (!isPlainObject(message)) {
    return { message, marked: false };
  }
  const content = message["content"];
  if (typeof content === "string") {
    return directive === null || content.length === 0
      ? { message, marked: false }
      : { message: { ...message, content: [{ type: "text", text: content, [CACHE_CONTROL_KEY]: directive }] }, marked: true };
  }
  if (!Array.isArray(content)) {
    return { message, marked: false };
  }
  const blocks = content.map((block: unknown) => (isPlainObject(block) && CACHE_CONTROL_KEY in block ? withoutKey(block, CACHE_CONTROL_KEY) : block));
  const at =
    directive === null ? -1 : blocks.findLastIndex((block) => isPlainObject(block) && typeof block["type"] === "string" && MARKABLE_BLOCKS.has(block["type"]));
  const last = blocks[at];
  if (at === -1 || !isPlainObject(last)) {
    return { message: { ...message, content: blocks }, marked: false };
  }
  return { message: { ...message, content: blocks.with(at, { ...last, [CACHE_CONTROL_KEY]: directive }) }, marked: true };
}

function withoutKey(block: Record<string, unknown>, key: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(block).filter(([name]) => name !== key));
}

/**
 * The stored transcript as one turn's runtime loads it: every breakpoint a prior turn's prompt left in a frame removed,
 * and `directive` on the last markable block of seed run `run`, when one is given. The stored rows are never changed.
 * `marked` says whether the pin landed.
 */
export function withCachePin(
  entries: readonly SessionStoreEntry[],
  pin: { readonly run: number; readonly directive: AnthropicCacheDirective } | null,
): { readonly entries: SessionStoreEntry[]; readonly marked: boolean } {
  let run = -1;
  let role: string | null = null;
  let last = -1;
  entries.forEach((entry, index) => {
    const row = entryRow(entry);
    if (row === null) {
      return;
    }
    if (row.role !== role) {
      run += 1;
      role = row.role;
    }
    if (pin !== null && run === pin.run && markedMessage(entry["message"], pin.directive).marked) {
      last = index;
    }
  });
  let marked = false;
  const out = entries.map((entry, index) => {
    if (!("message" in entry)) {
      return entry;
    }
    const next = markedMessage(entry["message"], index === last && pin !== null ? pin.directive : null);
    marked ||= next.marked;
    return { ...entry, message: next.message };
  });
  return { entries: out, marked };
}

// The resume gate: exact match required — a session holding MORE than the seed (e.g. a swipe's rejected reply) must NOT be resumed.
export function sessionMatchesSeed(entries: readonly SessionStoreEntry[], seed: readonly AgentSeedTurn[]): boolean {
  const { shared, stored, seeded } = sharedLeadingRuns(entries, seed);
  return stored === seeded && shared === seeded;
}

// Is the seed a leading prefix of the stored transcript (exact match, or the seed plus turns the SDK
// appended live)? The re-adoption gate: after a turn runs the subprocess appends its own frames, so a
// swipe-back finds the lineage grown past the pre-turn seed — an exact-only compare would false-diverge and re-fork.
export function sessionContainsSeedPrefix(entries: readonly SessionStoreEntry[], seed: readonly AgentSeedTurn[]): boolean {
  const { shared, seeded } = sharedLeadingRuns(entries, seed);
  return seeded > 0 && shared === seeded;
}

// A branch shares a non-trivial common prefix then diverges (swipe/edit), vs. an unrelated/window-slid
// transcript sharing nothing. "Non-trivial" = at least one fully-equal leading run in common, beyond the session-only
// greeting stub every greeting-first chat opens with: the stub is identical on both sides whatever the chat holds.
export function isBranchDivergence(entries: readonly SessionStoreEntry[], seed: readonly AgentSeedTurn[], greetingStubbed: boolean): boolean {
  return sharedLeadingRuns(entries, seed).shared > (greetingStubbed ? 1 : 0);
}

export function seedSessionId(chatId: ChatId, connectionId: UserConnectionId, seed: readonly AgentSeedTurn[], salt = 0): AgentSdkSessionId {
  return agentSdkSessionIdSchema.parse(deterministicId(`${chatId}\u0000${connectionId}\u0000${salt}\u0000${seedBody(seed)}`));
}

// The content-addressing body the lineage id folds: role + the projection of each row. The comparators fold same-role
// rows into one run first, so the id is finer than the match verdict: two seeds that differ only in where a run splits
// match one session and get two lineage ids.
function seedBody(seed: readonly AgentSeedTurn[]): string {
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
