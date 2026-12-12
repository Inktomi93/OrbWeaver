// domain/buddy/substrate/context — what one loop step sends, from the session record and the context size (D366).
// Pure: no database, no clock.
//
// THE RECORD IS NEVER CHANGED HERE. Trimming, the batch reminder, the restatement ask and the compaction cut all
// shape the copy one step sends. The trim decision reads the record's own size, which only grows, and trims whole
// blocks of old steps, so the sent history stays byte-identical from one step to the next until a block boundary
// moves; the system prompt and the tool definitions never change within a build.
//
// REASONING RIDES BY THE CARRY RUNG, NEVER BY THE TRIM. Anthropic requires the thinking blocks of a tool-use turn back
// with its tool results, and refuses a carried block whose prefix changed unless the request asks to drop it. So a
// step of the current tool chain (every step after the latest user entry) sends its reasoning parts whole, provenance
// included, even when its other bulk is trimmed; an earlier step sends none, which the vendor allows outside tool
// use; an `off` rung sends none at all. The wire asks `drop_block` on any rung above `off`, so a trimmed prefix
// costs a carried block, never the turn.
//
// A COMPACTION TURN SENDS NO TOOL BLOCKS. It is offered none of the loop's tools (at most its own summary tool, on a
// wire with no native schema carrier), and Anthropic refuses tool blocks the definitions do not cover, so its copy
// writes each call and result as text. The Agent SDK runs every offered tool itself and has
// no tool choice that forbids a call, so offering the tools under such a choice is no route on every wire.

import type { BUDDY_TASK, GenerationRead, ReasoningReplayMode } from "@orb/contracts/inference";
import { maxInputTokensOf, outputCeilingOf, REASONING_REPLAY_FLOOR, windowForPreset } from "@orb/contracts/inference";
import type { CarryReasoning } from "@orb/contracts/preset";
import { DEFAULT_MAX_OUTPUT_TOKENS } from "@orb/contracts/preset";
import type { BuddyBuildSpend } from "@orb/contracts/workloads";
import type { AssistantContentPart, ChatHistoryMessage, Resolved } from "@orb/inference";
import { cacheDepthCovering, generationReadOf, reasoningPart, reasoningPartsFor, routesOf, textPart, toolCallPart, toolResultRow } from "@orb/inference";
import { estimateTokens, windowInputRoom } from "@orb/kit/tokens";
import type { BuddyContextView, BuddyLoopEntry, BuddyStepUsage, BuddyTranscriptEntry } from "../contract/loop.ts";
import { BATCH_NUDGE_AFTER, KEEP_RECENT_STEPS, reportedTokens, SMALL_WINDOW_TOKENS, TRIM_START_SHARE } from "../contract/loop.ts";
import { BATCH_NUDGE_LINE, CONTINUE_LINE, compactionRowText, RESTATE_LINE } from "./prompt.ts";

type Entry<K extends BuddyLoopEntry["kind"]> = Extract<BuddyLoopEntry, { readonly kind: K }>;

/** The reply room this turn's request asks for: the intent's output cap materialized to the shared default, held
 *  under the model's stated ceiling because the wire clamps `max_tokens` there. The prompt room below is derived
 *  from this ONE number, so what the fit holds back and what the request sends cannot be two different caps. */
function outputReserveOf(read: GenerationRead, maxOutputTokens: number | undefined): number {
  const reserve = maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS;
  const ceiling = outputCeilingOf(read);
  return ceiling === undefined ? reserve : Math.min(reserve, ceiling);
}

/** The prompt room beside that reply: the context size over the reply cap, discounted by the shared estimator
 *  headroom chat's history fit applies. A model that states its input cap bounds the room with it; the cap already
 *  excludes the reply on a vendor that states the pair, so the reserve is not held out of it twice. */
export function promptRoomOf(size: number, read: GenerationRead, maxOutputTokens: number | undefined): number {
  const inputCap = maxInputTokensOf(read.generation);
  return windowInputRoom(size, outputReserveOf(read, maxOutputTokens), inputCap);
}

/** The size the loop runs on. It clamps to the model's window by the rule a preset's Max context clamps by
 *  ({@link windowForPreset}), so the two caps share one rule; a changed model clamps it again on the next read. */
export function contextSizeOf(read: GenerationRead, requested: number | null): Omit<BuddyContextView, "fill"> {
  const window = windowForPreset(read, requested ?? undefined).generation.context.window;
  const size = requested === null ? window : Math.min(requested, window);
  return {
    size,
    window,
    requested,
    clampReason: requested !== null && requested > window ? `the assigned model's window is ${String(window)} tokens` : null,
    smallWindow: size < SMALL_WINDOW_TOKENS,
  };
}

/** The smallest session the familiar works in on any route its connection offers: the user's size (`requested`, `null`
 *  for none) against each route's window. A familiar turn's reply cap is sized on it (`familiarTurnAsk`). */
export function smallestSessionOf(resolved: Resolved<typeof BUDDY_TASK>, requested: number | null): number {
  return Math.min(...routesOf(resolved).map((route) => contextSizeOf(generationReadOf(route), requested).size));
}

/** The latest compaction and the entries after it: what a step's copy is built from. */
export function visibleEntries(entries: readonly BuddyLoopEntry[]): {
  readonly compaction: Entry<"compaction"> | undefined;
  readonly rest: readonly BuddyLoopEntry[];
} {
  const compaction = entries.findLast((entry): entry is Entry<"compaction"> => entry.kind === "compaction");
  // A refused compaction and a reaction line are spend only: nothing the model reads, and nothing a compaction would
  // summarize.
  const record = entries.filter((entry) => entry.kind !== "compaction" && entry.kind !== "compaction-refused" && entry.kind !== "reaction");
  return { compaction, rest: compaction === undefined ? record : record.filter((entry) => entry.seq > compaction.throughSeq) };
}

/** Whether the next step is the restatement after a compaction: a compaction stands and no step has followed it. That
 *  step is offered no tools, so it is sent on the route a tool-less turn takes. */
export function restates(entries: readonly BuddyLoopEntry[]): boolean {
  const { compaction, rest } = visibleEntries(entries);
  return compaction !== undefined && !rest.some((entry) => entry.kind === "assistant");
}

function entryText(entry: BuddyLoopEntry): string {
  switch (entry.kind) {
    case "user":
      return entry.text;
    case "assistant":
      return [entry.text, ...entry.reasoning.map((part) => part.text), ...entry.calls.map((call) => call.arguments)].join("\n");
    case "tool":
      return entry.result;
    case "compaction":
      return compactionRowText(entry.summary, entry.openState);
    case "compaction-refused":
    case "reaction":
      return "";
    default: {
      const exhausted: never = entry;
      throw new Error(`unhandled buddy loop entry ${JSON.stringify(exhausted)}`);
    }
  }
}

/** The record's own size past the latest compaction, estimated with `estimateTokens`: the record half of
 *  {@link sendingTokens} (the fixed prefix is the caller's), which the trim decision and the compaction point weigh,
 *  and the before/after sizes a compaction's trace row names. */
export function recordTokensOf(entries: readonly BuddyLoopEntry[]): number {
  const { compaction, rest } = visibleEntries(entries);
  return [...(compaction === undefined ? [] : [compaction]), ...rest].reduce((sum, entry) => sum + estimateTokens(entryText(entry)), 0);
}

/** How full the next step's context is: the last step's reported prompt and reply, plus what arrived since. Before
 *  any step reported, the record's own estimate. */
function contextFill(entries: readonly BuddyLoopEntry[]): number {
  const { rest } = visibleEntries(entries);
  const lastIndex = rest.findLastIndex((entry) => entry.kind === "assistant" && entry.usage.tokensIn !== null);
  const last = rest[lastIndex];
  if (last?.kind !== "assistant" || last.usage.tokensIn === null) {
    return recordTokensOf(entries);
  }
  const since = rest.slice(lastIndex + 1).reduce((sum, entry) => sum + estimateTokens(entryText(entry)), 0);
  return last.usage.tokensIn + (last.usage.tokensOut ?? estimateTokens(entryText(last))) + since;
}

/** How many tokens the next request sends beside its reply. A reported prompt already counts the fixed `prefix` (the
 *  system prompt, the companion block and the tool definitions), so the prefix is added only to the record's own
 *  estimate, before any step reported. */
export function sendingTokens(entries: readonly BuddyLoopEntry[], prefix: number): number {
  const reported = visibleEntries(entries).rest.some((entry) => entry.kind === "assistant" && entry.usage.tokensIn !== null);
  return reported ? contextFill(entries) : recordTokensOf(entries) + prefix;
}

// The steps of a record: each assistant entry with the tool results that answer it. A user entry is its own step.
function stepsOf(entries: readonly BuddyLoopEntry[]): BuddyLoopEntry[][] {
  const steps: BuddyLoopEntry[][] = [];
  for (const entry of entries) {
    const open = steps.at(-1);
    if (entry.kind === "tool" && open !== undefined) {
      open.push(entry);
    } else {
      steps.push([entry]);
    }
  }
  return steps;
}

function trimmedNote(chars: number, what: string): string {
  return `[trimmed from this copy: ${String(chars)} characters ${what}]`;
}

// A write's body is bulk the model already wrote; the path stays so the step still reads.
function trimmedArguments(name: string, raw: string): string {
  if (name !== "write") {
    return raw;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return raw;
  }
  if (typeof parsed !== "object" || parsed === null || !("content" in parsed) || typeof parsed.content !== "string") {
    return raw;
  }
  return JSON.stringify({ ...parsed, content: trimmedNote(parsed.content.length, "written") });
}

function trimmed(entry: BuddyLoopEntry): BuddyLoopEntry {
  if (entry.kind === "tool") {
    return { ...entry, result: trimmedNote(entry.result.length, "of tool output; run the command again, or logs, to see it") };
  }
  if (entry.kind === "assistant") {
    return { ...entry, calls: entry.calls.map((call) => ({ ...call, arguments: trimmedArguments(call.name, call.arguments) })) };
  }
  return entry;
}

function withoutReasoning(entry: BuddyLoopEntry): BuddyLoopEntry {
  return entry.kind === "assistant" && entry.reasoning.length > 0 ? { ...entry, reasoning: [] } : entry;
}

// Where the current tool chain starts in `rest`: after the latest user entry, or at the start when a compaction
// covered it.
function chainStart(rest: readonly BuddyLoopEntry[]): number {
  return rest.findLastIndex((entry) => entry.kind === "user") + 1;
}

// An entry with only the reasoning the route takes back: a session can move to a route that replays only signed
// thinking after a plain part was stored.
function replayedBy(entry: BuddyLoopEntry, replay: ReasoningReplayMode): BuddyLoopEntry {
  return entry.kind === "assistant" ? { ...entry, reasoning: reasoningPartsFor(entry.reasoning, replay) } : entry;
}

// The entries with reasoning only where `carry` lets it ride back, and only what the route takes back.
function carriedEntries(rest: readonly BuddyLoopEntry[], carry: CarryReasoning, replay: ReasoningReplayMode): readonly BuddyLoopEntry[] {
  switch (carry) {
    case "off":
      return rest.map(withoutReasoning);
    case "tool-chain": {
      const chain = chainStart(rest);
      return rest.map((entry, index) => (index < chain ? withoutReasoning(entry) : replayedBy(entry, replay)));
    }
    case "conversation":
      return rest.map((entry) => replayedBy(entry, replay));
    default: {
      const exhausted: never = carry;
      throw new Error(`unhandled carry rung ${JSON.stringify(exhausted)}`);
    }
  }
}

function rowsOf(entry: BuddyLoopEntry): ChatHistoryMessage[] {
  switch (entry.kind) {
    case "user":
      return [{ role: "user", content: [textPart(entry.text)] }];
    case "assistant": {
      const content: AssistantContentPart[] = [
        ...entry.reasoning.map(reasoningPart),
        ...(entry.text === "" ? [] : [textPart(entry.text)]),
        ...entry.calls.map((call) => toolCallPart(call, call)),
      ];
      return content.length === 0 ? [] : [{ role: "assistant", content }];
    }
    case "tool":
      // A stored exchange: not materialized after this copy's depth, so the row counts and is not transparent to it.
      return [toolResultRow(entry)];
    case "compaction":
    case "compaction-refused":
    case "reaction":
      return [];
    default: {
      const exhausted: never = entry;
      throw new Error(`unhandled buddy loop entry ${JSON.stringify(exhausted)}`);
    }
  }
}

// Consecutive steps, newest first, that each made exactly one call, a `bash` call: single lookups in a row.
function singleLookupRun(rest: readonly BuddyLoopEntry[]): number {
  let run = 0;
  for (const entry of rest.toReversed()) {
    if (entry.kind === "tool") {
      continue;
    }
    if (entry.kind !== "assistant" || entry.calls.length !== 1 || entry.calls[0]?.name !== "bash") {
      break;
    }
    run += 1;
  }
  return run;
}

// One step's copy with each record entry written by `rows`: the compaction row, the shaped entries, then the tail.
function copyOf(
  entries: readonly BuddyLoopEntry[],
  size: number,
  reasoning: { readonly carry: CarryReasoning; readonly replay: ReasoningReplayMode },
  rows: (entry: BuddyLoopEntry) => ChatHistoryMessage[],
): { readonly history: readonly ChatHistoryMessage[]; readonly restatement: boolean; readonly tailRows: number } {
  const { compaction, rest } = visibleEntries(entries);
  const steps = stepsOf(carriedEntries(rest, reasoning.carry, reasoning.replay));
  const trimSteps =
    recordTokensOf(entries) > size * TRIM_START_SHARE ? Math.max(0, Math.floor((steps.length - KEEP_RECENT_STEPS) / KEEP_RECENT_STEPS) * KEEP_RECENT_STEPS) : 0;
  const shaped = steps.flatMap((step, index) => (index < trimSteps ? step.map(trimmed) : step));
  const restatement = restates(entries);
  const endsOnReply = rest.at(-1)?.kind === "assistant";
  const tail = [
    ...(restatement ? [RESTATE_LINE] : []),
    ...(endsOnReply ? [CONTINUE_LINE] : []),
    ...(singleLookupRun(rest) >= BATCH_NUDGE_AFTER ? [BATCH_NUDGE_LINE] : []),
  ];
  const history: readonly ChatHistoryMessage[] = [
    ...(compaction === undefined
      ? []
      : [{ role: "user", content: [textPart(compactionRowText(compaction.summary, compaction.openState))] } satisfies ChatHistoryMessage]),
    ...shaped.flatMap(rows),
    ...tail.map((text): ChatHistoryMessage => ({ role: "user", content: [textPart(text)] })),
  ];
  return { history, restatement, tailRows: tail.length };
}

/** The copy one step sends, whether it is the restatement step after a compaction (offered no tools), and the cache
 *  depth that copy pins. `carry` is the turn's resolved reasoning rung, the one the wire also reads, and `replay` what
 *  the route's model takes back of its own thinking (`reasoningReplayOf`). */
export function sendCopy(
  entries: readonly BuddyLoopEntry[],
  size: number,
  carry: CarryReasoning,
  replay: ReasoningReplayMode,
): { readonly history: readonly ChatHistoryMessage[]; readonly restatement: boolean; readonly cacheBreakpointDepth: number | undefined } {
  const { history, restatement, tailRows } = copyOf(entries, size, { carry, replay }, rowsOf);
  // The pin sits on the last row the record wrote, above this turn's synthetic tail. A tail line repeats byte for
  // byte only until the next turn rewrites it, so pinning one is a guaranteed wasted cache write; the depth comes
  // from the one counter SHAPE and the placer share, over these very rows (`toolExchange` marks what postdates it).
  return {
    history,
    restatement,
    cacheBreakpointDepth: cacheDepthCovering(history, history.length - tailRows - 1),
  };
}

// An entry as the text a compaction turn reads in place of its tool blocks: a call keeps the arguments the model
// wrote, byte for byte, and a result reads as the user's. Reasoning is not sent.
function flatRowsOf(entry: BuddyLoopEntry): ChatHistoryMessage[] {
  switch (entry.kind) {
    case "user":
      return [{ role: "user", content: [textPart(entry.text)] }];
    case "assistant": {
      const content = [...(entry.text === "" ? [] : [textPart(entry.text)]), ...entry.calls.map((call) => textPart(`[called ${call.name} ${call.arguments}]`))];
      return content.length === 0 ? [] : [{ role: "assistant", content }];
    }
    case "tool":
      return [{ role: "user", content: [textPart(`[${entry.isError ? "failed" : "result"}: ${entry.result}]`)] }];
    case "compaction":
    case "compaction-refused":
    case "reaction":
      return [];
    default: {
      const exhausted: never = entry;
      throw new Error(`unhandled buddy loop entry ${JSON.stringify(exhausted)}`);
    }
  }
}

/** A compaction turn's copy: the step copy with every tool block written as text and no reasoning, so the turn needs
 *  no tools on any wire. The record is unchanged. */
export function compactionCopy(entries: readonly BuddyLoopEntry[], size: number): readonly ChatHistoryMessage[] {
  return copyOf(entries, size, { carry: "off", replay: REASONING_REPLAY_FLOOR }, flatRowsOf).history;
}

// A local connection has no money check: it still counts tokens, and its spend carries no money.
export function spendOf(usages: readonly BuddyStepUsage[], metered: boolean): BuddyBuildSpend {
  return {
    tokens: usages.reduce((sum, usage) => sum + reportedTokens(usage), 0),
    costUsd: metered ? usages.reduce((sum, usage) => sum + (usage.costUsd ?? 0), 0) : null,
  };
}

export function recordUsages(entries: readonly BuddyLoopEntry[]): BuddyStepUsage[] {
  return entries.flatMap((entry) => (entry.kind === "user" || entry.kind === "tool" ? [] : [entry.usage]));
}

/** A record as the pane reads it: a step's reasoning as its text, and no opaque wire provenance. */
export function transcriptOf(entries: readonly BuddyLoopEntry[]): readonly BuddyTranscriptEntry[] {
  return entries.flatMap((entry): BuddyTranscriptEntry[] => {
    if (entry.kind === "compaction-refused" || entry.kind === "reaction") {
      return [];
    }
    return entry.kind === "assistant"
      ? [
          {
            ...entry,
            reasoning: entry.reasoning.map((part) => part.text).join(""),
            calls: entry.calls.map(({ toolCallId, name, arguments: args }) => ({ toolCallId, name, arguments: args })),
          },
        ]
      : [entry];
  });
}
