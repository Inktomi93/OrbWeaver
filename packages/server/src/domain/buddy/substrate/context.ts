// domain/buddy/substrate/context — what one loop step sends, from the session record and the context size (D366).
// Pure: no database, no clock.
//
// THE RECORD IS NEVER CHANGED HERE. Trimming, the batch reminder, the restatement ask and the compaction cut all
// shape the copy one step sends. The trim decision reads the record's own size, which only grows, and trims whole
// blocks of old steps, so the sent history stays byte-identical from one step to the next until a block boundary
// moves; the system prompt and the tool definitions never change within a build.

import type { ChatContentPart } from "@orb/contracts/chat";
import type { GenerationCapability } from "@orb/contracts/inference";
import { windowForPreset } from "@orb/contracts/inference";
import type { ChatHistoryMessage } from "@orb/inference";
import { estimateTokens } from "@orb/kit/tokens";
import type { BuddyContextView, BuddyLoopEntry } from "../contract/loop.ts";
import { BATCH_NUDGE_AFTER, KEEP_RECENT_STEPS, SMALL_WINDOW_TOKENS, TRIM_START_SHARE } from "../contract/loop.ts";
import { BATCH_NUDGE_LINE, compactionRowText, RESTATE_LINE } from "./prompt.ts";

type Entry<K extends BuddyLoopEntry["kind"]> = Extract<BuddyLoopEntry, { readonly kind: K }>;

/** The size the loop runs on. It clamps to the model's window by the rule a preset's Max context clamps by
 *  ({@link windowForPreset}), so the two caps share one rule; a changed model clamps it again on the next read. */
export function contextSizeOf(generation: GenerationCapability, requested: number | null): Omit<BuddyContextView, "fill"> {
  const window = windowForPreset(generation, requested ?? undefined).context.window;
  const size = requested === null ? window : Math.min(requested, window);
  return {
    size,
    window,
    requested,
    clampReason: requested !== null && requested > window ? `the assigned model's window is ${String(window)} tokens` : null,
    smallWindow: size < SMALL_WINDOW_TOKENS,
  };
}

/** The latest compaction and the entries after it: what a step's copy is built from. */
export function visibleEntries(entries: readonly BuddyLoopEntry[]): {
  readonly compaction: Entry<"compaction"> | undefined;
  readonly rest: readonly BuddyLoopEntry[];
} {
  const compaction = entries.findLast((entry): entry is Entry<"compaction"> => entry.kind === "compaction");
  return { compaction, rest: compaction === undefined ? entries : entries.filter((entry) => entry.seq > compaction.throughSeq && entry.kind !== "compaction") };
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
    default: {
      const exhausted: never = entry;
      throw new Error(`unhandled buddy loop entry ${JSON.stringify(exhausted)}`);
    }
  }
}

/** The record's own size past the latest compaction, estimated. Only the trim decision reads it. */
function recordTokens(entries: readonly BuddyLoopEntry[]): number {
  const { compaction, rest } = visibleEntries(entries);
  return [...(compaction === undefined ? [] : [compaction]), ...rest].reduce((sum, entry) => sum + estimateTokens(entryText(entry)), 0);
}

/** How full the next step's context is: the last step's reported prompt and reply, plus what arrived since. Before
 *  any step reported, the record's own estimate. */
export function contextFill(entries: readonly BuddyLoopEntry[]): number {
  const { rest } = visibleEntries(entries);
  const lastIndex = rest.findLastIndex((entry) => entry.kind === "assistant" && entry.usage.tokensIn !== null);
  const last = rest[lastIndex];
  if (last?.kind !== "assistant" || last.usage.tokensIn === null) {
    return recordTokens(entries);
  }
  const since = rest.slice(lastIndex + 1).reduce((sum, entry) => sum + estimateTokens(entryText(entry)), 0);
  return last.usage.tokensIn + (last.usage.tokensOut ?? estimateTokens(entryText(last))) + since;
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
    return { ...entry, reasoning: [], calls: entry.calls.map((call) => ({ ...call, arguments: trimmedArguments(call.name, call.arguments) })) };
  }
  return entry;
}

function rowsOf(entry: BuddyLoopEntry): ChatHistoryMessage[] {
  switch (entry.kind) {
    case "user":
      return [{ role: "user", content: [{ type: "text", text: entry.text }] }];
    case "assistant": {
      const content: ChatContentPart[] = [
        ...entry.reasoning,
        ...(entry.text === "" ? [] : [{ type: "text", text: entry.text } as const]),
        ...entry.calls.map(
          (call) =>
            ({
              type: "tool-call",
              toolCallId: call.toolCallId,
              name: call.name,
              arguments: call.arguments,
              ...(call.thoughtSignature === undefined ? {} : { thoughtSignature: call.thoughtSignature }),
            }) as const,
        ),
      ];
      return content.length === 0 ? [] : [{ role: "assistant", content }];
    }
    case "tool":
      return [{ role: "tool", content: [{ type: "tool-result", toolCallId: entry.toolCallId, content: entry.result, isError: entry.isError }] }];
    case "compaction":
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

/** The copy one step sends, and whether it is the restatement step after a compaction (offered no tools). */
export function sendCopy(entries: readonly BuddyLoopEntry[], size: number): { readonly history: readonly ChatHistoryMessage[]; readonly restatement: boolean } {
  const { compaction, rest } = visibleEntries(entries);
  const steps = stepsOf(rest);
  const trimSteps =
    recordTokens(entries) > size * TRIM_START_SHARE ? Math.max(0, Math.floor((steps.length - KEEP_RECENT_STEPS) / KEEP_RECENT_STEPS) * KEEP_RECENT_STEPS) : 0;
  const shaped = steps.flatMap((step, index) => (index < trimSteps ? step.map(trimmed) : step));
  const restatement = compaction !== undefined && !rest.some((entry) => entry.kind === "assistant");
  const tail = [...(restatement ? [RESTATE_LINE] : []), ...(singleLookupRun(rest) >= BATCH_NUDGE_AFTER ? [BATCH_NUDGE_LINE] : [])];
  return {
    history: [
      ...(compaction === undefined
        ? []
        : [{ role: "user", content: [{ type: "text", text: compactionRowText(compaction.summary, compaction.openState) }] } as const]),
      ...shaped.flatMap(rowsOf),
      ...tail.map((text) => ({ role: "user", content: [{ type: "text", text }] }) as const),
    ],
    restatement,
  };
}
