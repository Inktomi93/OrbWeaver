// What one loop step sends from the session record (D366). The record is never changed here: `visibleEntries` keeps
// exactly the entries after the newest compaction, `carriedEntries` (through `sendCopy`) carries reasoning only where
// the rung allows, and the copy never emits a tool result before the call that answers it or moves a step out of
// record order.
//
// Red: `rowsOf` emitting a tool result as its own row ahead of the assistant call (the pairing case), and a
// `carriedEntries` that keeps reasoning on the `off` rung (the carry case).
// @subject packages/server/src/domain/buddy/substrate/context.ts

import type { ChatReasoningPart } from "@orb/contracts/chat";
import { mintToolCallId, PLAIN_REASONING_PROVENANCE } from "@orb/contracts/chat";
import type { ReasoningReplayMode } from "@orb/contracts/inference";
import type { ChatHistoryMessage } from "@orb/inference";
import { toolResultText } from "@orb/inference";
import { estimateTokens } from "@orb/kit/tokens";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { buddyStepCopies, entryTag } from "@orb/testkit/node/arbitraries";
import fc from "fast-check";
import type { BuddyLoopEntry, BuddyStepUsage, BuddyToolCall } from "#server/domain/buddy/contract/loop.ts";
import { BATCH_NUDGE_AFTER, TRIM_START_SHARE } from "#server/domain/buddy/contract/loop.ts";
import { compactionCopy, recordTokensOf, sendCopy, sendingTokens, spendOf, transcriptOf, visibleEntries } from "#server/domain/buddy/substrate/context.ts";
import { BATCH_NUDGE_LINE, CONTINUE_LINE } from "#server/domain/buddy/substrate/prompt.ts";

const usage = (tokensIn: number | null, tokensOut: number | null, costUsd: number | null = null): BuddyStepUsage => ({
  tokensIn,
  tokensOut,
  costUsd,
  costProvenance: costUsd === null ? "unrecorded" : "measured",
});
const thinking = (...texts: readonly string[]): readonly ChatReasoningPart[] => texts.map((text) => ({ type: "reasoning", text }));

let nextCall = 0;
function mintCall(name: string, args: Readonly<Record<string, unknown>>): BuddyToolCall {
  nextCall += 1;
  return { toolCallId: mintToolCallId(`call-${String(nextCall)}`), name, arguments: JSON.stringify(args) };
}

function user(seq: number, text: string): BuddyLoopEntry {
  return { kind: "user", seq, text };
}

function step(seq: number, text: string, calls: readonly BuddyToolCall[], usageRow: BuddyStepUsage): Extract<BuddyLoopEntry, { readonly kind: "assistant" }> {
  return { kind: "assistant", seq, text, reasoning: [], calls, usage: usageRow, restatement: false };
}

function answer(seq: number, made: BuddyToolCall, result: string, isError = false): BuddyLoopEntry {
  return {
    kind: "tool",
    seq,
    toolCallId: made.toolCallId,
    name: made.name,
    arguments: made.arguments,
    result,
    isError,
    seen: [],
    asked: [],
    ran: [],
    checks: [],
  };
}

const TOOL_TRIMMED = "of tool output; run the command again, or logs, to see it";
const trimNote = (chars: number, what: string): string => `[trimmed from this copy: ${String(chars)} characters ${what}]`;

// The parts of a sent row. A system row's content is its own string; the copy sends none.
type SentPart = Exclude<ChatHistoryMessage, { readonly role: "system" }>["content"][number];
function partsOf(message: ChatHistoryMessage): readonly SentPart[] {
  return message.role === "system" ? [] : message.content;
}

// A call's arguments as the wire serializes its input.
function callArguments(copy: ReturnType<typeof sendCopy>): ReadonlyMap<string, string> {
  return new Map(copy.history.flatMap(partsOf).flatMap((part) => (part.type === "tool-call" ? [[part.toolCallId, JSON.stringify(part.input)] as const] : [])));
}

function toolResults(copy: ReturnType<typeof sendCopy>): ReadonlyMap<string, string> {
  return new Map(copy.history.flatMap(partsOf).flatMap((part) => (part.type === "tool-result" ? [[part.toolCallId, toolResultText(part)] as const] : [])));
}

// Six steps: two single-message steps, two steps that answer a call, and a kept tail. A size of 0 trims the first
// four blocks and keeps the newest two, so one call of each kind is cut and one is left whole.
function longRecord(): {
  readonly entries: readonly BuddyLoopEntry[];
  readonly firstWrite: BuddyToolCall;
  readonly bashLookup: BuddyToolCall;
  readonly secondWrite: BuddyToolCall;
  readonly lastLookup: BuddyToolCall;
  readonly results: Readonly<Record<"first" | "bash" | "second" | "last", string>>;
} {
  const firstWrite = mintCall("write", { path: "/work/a.txt", content: "hello" });
  const bashLookup = mintCall("bash", { script: "echo hi", content: "keep" });
  const secondWrite = mintCall("write", { path: "/work/b.txt", content: "later" });
  const lastLookup = mintCall("bash", { script: "echo bye" });
  const results = {
    first: "write output that is long enough to matter",
    bash: "bash output that is long enough to matter",
    second: "second write output",
    last: "third output",
  } as const;
  return {
    entries: [
      user(1, "first"),
      step(2, "one", [firstWrite, bashLookup], usage(10, 1)),
      answer(3, firstWrite, results.first),
      answer(4, bashLookup, results.bash),
      user(5, "second"),
      step(6, "two", [secondWrite], usage(10, 1)),
      answer(7, secondWrite, results.second),
      user(8, "third"),
      step(9, "three", [lastLookup], usage(10, 1)),
      answer(10, lastLookup, results.last),
    ],
    firstWrite,
    bashLookup,
    secondWrite,
    lastLookup,
    results,
  };
}

test("visibleEntries keeps exactly the record after the newest successful compaction", () => {
  fc.assert(
    fc.property(buddyStepCopies, ({ entries }) => {
      const { compaction, rest } = visibleEntries(entries);

      // A refused compaction and a reaction line are spend only: neither becomes the cut.
      const newest = entries.findLast((entry) => entry.kind === "compaction");
      expect(compaction?.seq).toBe(newest?.seq);

      // Nothing the copy reads is a compaction or a spend-only entry, and nothing at or before the cut is left in it.
      const cut = compaction?.throughSeq ?? -1;
      // A generated record can end on its cut, so the copy may be empty; the record-order check below is the control.
      for (const entry of rest) {
        expect(["compaction", "compaction-refused", "reaction"]).not.toContain(entry.kind);
        expect(entry.seq).toBeGreaterThan(cut);
      }

      // Every entry after the cut is there, in record order: nothing is dropped and nothing is duplicated.
      const expected = entries.flatMap((entry) =>
        entry.kind !== "compaction" &&
        entry.kind !== "compaction-refused" &&
        entry.kind !== "reaction" &&
        (compaction === undefined || entry.seq > compaction.throughSeq)
          ? [entry.seq]
          : [],
      );
      expect(rest.map((entry) => entry.seq)).toEqual(expected);
    }),
  );
});

test("the copy carries reasoning only where the rung allows it", () => {
  fc.assert(
    fc.property(buddyStepCopies, ({ entries, size, carry }) => {
      const { rest } = visibleEntries(entries);
      const chainStart = rest.findLastIndex((entry) => entry.kind === "user") + 1;
      const expected: string[] = [];
      rest.forEach((entry, index) => {
        if (entry.kind !== "assistant") {
          return;
        }
        const carried = carry === "conversation" || (carry === "tool-chain" && index >= chainStart);
        if (carried) {
          expected.push(...entry.reasoning.map((part) => part.text));
        }
      });

      const actual: string[] = [];
      for (const message of sendCopy(entries, size, carry, "text").history) {
        for (const part of partsOf(message)) {
          if (part.type === "reasoning") {
            actual.push(part.text);
          }
        }
      }
      expect(actual).toEqual(expected);
    }),
  );
});

test("a plain thought rides back only to a route that takes plain text, beside a signed one that rides to either", () => {
  const made = mintCall("bash", { script: "echo hi" });
  const plain: ChatReasoningPart = { type: "reasoning", text: "plain thought", provenance: PLAIN_REASONING_PROVENANCE };
  const signed: ChatReasoningPart = { type: "reasoning", text: "signed thought", meta: { anthropic: { signature: "sig-1" } } };
  const entries = [user(1, "go"), { ...step(2, "look", [made], usage(10, 1)), reasoning: [plain, signed] }, answer(3, made, "hi")];
  const sentThoughts = (replay: ReasoningReplayMode): readonly string[] =>
    sendCopy(entries, 10_000_000, "tool-chain", replay).history.flatMap((message) =>
      partsOf(message).flatMap((part) => (part.type === "reasoning" ? [part.text] : [])),
    );
  expect(sentThoughts("text")).toEqual(["plain thought", "signed thought"]);
  expect(sentThoughts("signed")).toEqual(["signed thought"]);
});

test("the copy answers every call after it, in the record's own step order", () => {
  fc.assert(
    fc.property(buddyStepCopies, ({ entries, size, carry }) => {
      const { rest } = visibleEntries(entries);
      const copy = sendCopy(entries, size, carry, "text");
      const parts = copy.history.flatMap(partsOf);

      const calls: string[] = [];
      const results: string[] = [];
      for (const part of parts) {
        if (part.type === "tool-call") {
          calls.push(part.toolCallId);
        }
        if (part.type === "tool-result") {
          results.push(part.toolCallId);
        }
      }

      // A step's calls and its answers stay in their own order, and every answer has its call before it.
      expect(calls).toEqual(rest.flatMap((entry) => (entry.kind === "assistant" ? entry.calls.map((call) => call.toolCallId) : [])));
      expect(results).toEqual(rest.flatMap((entry) => (entry.kind === "tool" ? [entry.toolCallId] : [])));
      const firstCallAt = new Map<string, number>();
      parts.forEach((part, index) => {
        if (part.type === "tool-call" && !firstCallAt.has(part.toolCallId)) {
          firstCallAt.set(part.toolCallId, index);
        }
      });
      const answeredWithoutEarlierCall = parts.flatMap((part, index) => {
        if (part.type !== "tool-result") {
          return [];
        }
        const callAt = firstCallAt.get(part.toolCallId);
        return callAt !== undefined && callAt < index ? [] : [part.toolCallId];
      });
      expect(answeredWithoutEarlierCall).toEqual([]);

      // The copy moves in record order: each step's tag appears no earlier than the step before it, whether the step
      // was trimmed or not.
      const text = JSON.stringify(copy.history);
      let cursor = 0;
      for (const entry of rest) {
        if (entry.kind !== "user" && entry.kind !== "assistant") {
          continue;
        }
        const at = text.indexOf(entryTag(entry.seq), cursor);
        expect(at).toBeGreaterThanOrEqual(cursor);
        cursor = at + 1;
      }
    }),
  );
});

test("the record's size counts a step's reply, its thinking and every call's arguments", () => {
  const made = mintCall("bash", { script: "echo hi" });
  const entries = [{ ...step(1, "look", [made], usage(10, 1)), reasoning: thinking("a fairly long reasoning sentence here") }];
  expect(recordTokensOf(entries)).toBe(estimateTokens(["look", "a fairly long reasoning sentence here", made.arguments].join("\n")));
});

test("the fill counts from the newest step that reported its prompt, not a later step that reported none", () => {
  const entries = [user(1, "u"), step(2, "first", [], usage(100, 10)), step(3, "second", [], usage(null, null))];
  expect(sendingTokens(entries, 0)).toBe(100 + 10 + estimateTokens("second"));
});

test("a trim cuts an old block whole: its write body and each result become the note, and a non-write call keeps its bytes", () => {
  const { entries, firstWrite, bashLookup, secondWrite, lastLookup, results } = longRecord();
  const copy = sendCopy(entries, 0, "off", "text");
  const args = callArguments(copy);
  expect(JSON.parse(args.get(firstWrite.toolCallId) ?? "{}")).toEqual({ path: "/work/a.txt", content: trimNote("hello".length, "written") });
  expect(args.get(bashLookup.toolCallId)).toBe(bashLookup.arguments);
  expect(JSON.parse(args.get(secondWrite.toolCallId) ?? "{}")).toEqual({ path: "/work/b.txt", content: trimNote("later".length, "written") });
  expect(args.get(lastLookup.toolCallId)).toBe(lastLookup.arguments);
  const answered = toolResults(copy);
  expect(answered.get(firstWrite.toolCallId)).toBe(trimNote(results.first.length, TOOL_TRIMMED));
  expect(answered.get(bashLookup.toolCallId)).toBe(trimNote(results.bash.length, TOOL_TRIMMED));
  expect(answered.get(secondWrite.toolCallId)).toBe(trimNote(results.second.length, TOOL_TRIMMED));
  expect(answered.get(lastLookup.toolCallId)).toBe(results.last);
});

test("trimming starts past the share, never at it", () => {
  const { entries, firstWrite, secondWrite, lastLookup, results } = longRecord();
  const copy = sendCopy(entries, recordTokensOf(entries) / TRIM_START_SHARE, "off", "text");
  expect(callArguments(copy).get(firstWrite.toolCallId)).toBe(firstWrite.arguments);
  expect(callArguments(copy).get(secondWrite.toolCallId)).toBe(secondWrite.arguments);
  expect(toolResults(copy).get(firstWrite.toolCallId)).toBe(results.first);
  expect(toolResults(copy).get(lastLookup.toolCallId)).toBe(results.last);
});

test("a trim block never reaches the first step it keeps", () => {
  const first = mintCall("bash", { script: "ls" });
  const kept = mintCall("write", { path: "/work/c.txt", content: "keep" });
  const entries = [
    { kind: "compaction", seq: 1, summary: "so far", openState: "here", throughSeq: 0, manual: false, usage: usage(5, 1) },
    step(2, "restated", [first], usage(10, 1)),
    answer(3, first, "the first result"),
    user(4, "go"),
    step(5, "later", [kept], usage(10, 1)),
    answer(6, kept, "the kept result"),
    user(7, "and then"),
  ] satisfies readonly BuddyLoopEntry[];
  const copy = sendCopy(entries, 0, "off", "text");
  expect(callArguments(copy).get(kept.toolCallId)).toBe(kept.arguments);
  expect(toolResults(copy).get(kept.toolCallId)).toBe("the kept result");
  expect(toolResults(copy).get(first.toolCallId)).toBe(trimNote("the first result".length, TOOL_TRIMMED));
});

test("the copy asks a reply to continue, and asks for batches only after single bash lookups", () => {
  const lookupRecord = (callsOf: (index: number) => readonly BuddyToolCall[]): readonly BuddyLoopEntry[] => {
    const entries: BuddyLoopEntry[] = [user(1, "go")];
    let seq = 1;
    for (let index = 0; index < BATCH_NUDGE_AFTER; index += 1) {
      seq += 1;
      const calls = callsOf(index);
      entries.push(step(seq, `look ${String(index)}`, calls, usage(10, 1)));
      for (const made of calls) {
        seq += 1;
        entries.push(answer(seq, made, "ok"));
      }
    }
    return entries;
  };
  const textsOf = (entries: readonly BuddyLoopEntry[]): readonly string[] =>
    sendCopy(entries, 10_000_000, "off", "text").history.flatMap((message) => partsOf(message).flatMap((part) => (part.type === "text" ? [part.text] : [])));

  expect(textsOf(lookupRecord(() => [mintCall("bash", { script: "ls" })]))).toContain(BATCH_NUDGE_LINE);
  expect(textsOf(lookupRecord(() => [mintCall("bash", { script: "ls" }), mintCall("write", { path: "/work/x", content: "x" })]))).not.toContain(
    BATCH_NUDGE_LINE,
  );
  expect(textsOf(lookupRecord(() => [mintCall("write", { path: "/work/y", content: "y" })]))).not.toContain(BATCH_NUDGE_LINE);

  const reply = [user(1, "hi"), step(2, "done", [], usage(10, 1))];
  expect(sendCopy(reply, 10_000_000, "off", "text").history.at(-1)).toEqual({ role: "user", content: [{ type: "text", text: CONTINUE_LINE }] });
});

test("the cache pin covers the last row the record wrote, above the copy's own tail", () => {
  const made = mintCall("bash", { script: "ls" });
  const answered = [user(1, "hi"), step(2, "look", [made], usage(10, 1)), answer(3, made, "ok")];
  expect(sendCopy(answered, 10_000_000, "off", "text").cacheBreakpointDepth).toBe(0);
  const replied = [...answered, step(4, "done", [], usage(20, 5))];
  expect(sendCopy(replied, 10_000_000, "off", "text").cacheBreakpointDepth).toBe(1);
});

test("a step with nothing to say sends no empty assistant row", () => {
  const entries = [user(1, "hi"), step(2, "", [], usage(null, null))];
  expect(sendCopy(entries, 10_000_000, "off", "text").history).toEqual([
    { role: "user", content: [{ type: "text", text: "hi" }] },
    { role: "user", content: [{ type: "text", text: CONTINUE_LINE }] },
  ]);
});

test("a compaction copy writes every tool block as text, keeps every text part, and reads a tool row as the user's", () => {
  const first = mintCall("bash", { script: "ls" });
  const second = mintCall("bash", { script: "ok" });
  const entries = [
    user(1, "ask"),
    step(2, "working", [first], usage(10, 1)),
    answer(3, first, "boom", true),
    step(4, "", [second], usage(10, 1)),
    answer(5, second, "fine"),
    step(6, "done", [], usage(10, 1)),
  ];
  const copy = compactionCopy(entries, 10_000_000);
  const parts = copy.flatMap(partsOf);
  expect(nonEmpty(parts).every((part) => part.type === "text")).toBe(true);
  const texts = parts.flatMap((part) => (part.type === "text" ? [part.text] : []));
  expect(texts).toEqual(
    expect.arrayContaining([
      "ask",
      "working",
      `[called bash ${first.arguments}]`,
      "[failed: boom]",
      `[called bash ${second.arguments}]`,
      "[result: fine]",
      "done",
      CONTINUE_LINE,
    ]),
  );
  expect(copy.map((message) => message.role)).not.toContain("tool");
  expect(copy.find((message) => partsOf(message).some((part) => part.type === "text" && part.text === "[failed: boom]"))?.role).toBe("user");
  expect(copy.find((message) => partsOf(message).some((part) => part.type === "text" && part.text === "done"))?.role).toBe("assistant");
});

test("a compaction copy writes each call's arguments as the model sent them, not re-serialized", () => {
  const spaced: BuddyToolCall = { toolCallId: mintToolCallId("call-spaced"), name: "read", arguments: '{"path": "a.txt", "n": 1.0}' };
  const quoted: BuddyToolCall = { toolCallId: mintToolCallId("call-quoted"), name: "note", arguments: '"just a string"' };
  const entries = [user(1, "ask"), step(2, "", [spaced, quoted], usage(10, 1)), answer(3, spaced, "ok"), answer(4, quoted, "ok")];
  const texts = compactionCopy(entries, 10_000_000)
    .flatMap(partsOf)
    .flatMap((part) => (part.type === "text" ? [part.text] : []));
  expect(texts).toEqual(expect.arrayContaining(['[called read {"path": "a.txt", "n": 1.0}]', '[called note "just a string"]']));
});

test("spend counts every reported token, and money only on a metered connection", () => {
  expect(spendOf([usage(100, 10, 0.25), usage(50, 5, 0.5)], true)).toEqual({ tokens: 165, costUsd: 0.75 });
  expect(spendOf([usage(100, 10, 0.25)], false)).toEqual({ tokens: 110, costUsd: null });
});

test("the transcript reads a step's reasoning parts as one string", () => {
  const made = mintCall("bash", { script: "ls" });
  const entry = { ...step(1, "hi", [made], usage(10, 1)), reasoning: thinking("one", "two") };
  const [transcript] = transcriptOf([entry]);
  expect(transcript?.kind).toBe("assistant");
  expect(transcript?.kind === "assistant" ? transcript.reasoning : null).toBe("onetwo");
});
