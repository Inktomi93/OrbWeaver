// What one loop step sends from the session record (D366). The record is never changed here: `visibleEntries` keeps
// exactly the entries after the newest compaction, `carriedEntries` (through `sendCopy`) carries reasoning only where
// the rung allows, and the copy never emits a tool result before the call that answers it or moves a step out of
// record order.
//
// Red: `rowsOf` emitting a tool result as its own row ahead of the assistant call (the pairing case), and a
// `carriedEntries` that keeps reasoning on the `off` rung (the carry case).
// @subject packages/server/src/domain/buddy/substrate/context.ts

import { expect, test } from "@orb/testkit/node";
import { buddyStepCopies, entryTag } from "@orb/testkit/node/arbitraries";
import fc from "fast-check";
import { sendCopy, visibleEntries } from "#server/domain/buddy/substrate/context.ts";

test("visibleEntries keeps exactly the record after the newest successful compaction", () => {
  fc.assert(
    fc.property(buddyStepCopies, ({ entries }) => {
      const { compaction, rest } = visibleEntries(entries);

      // A refused compaction is spend only: it never becomes the cut.
      const newest = entries.findLast((entry) => entry.kind === "compaction");
      expect(compaction?.seq).toBe(newest?.seq);

      // Nothing the copy reads is a compaction, and nothing at or before the cut is left in it.
      const cut = compaction?.throughSeq ?? -1;
      expect(rest.filter((entry) => entry.kind === "compaction" || entry.kind === "compaction-refused")).toEqual([]);
      expect(rest.filter((entry) => entry.seq <= cut)).toEqual([]);

      // Every entry after the cut is there, in record order: nothing is dropped and nothing is duplicated.
      const expected = entries.flatMap((entry) =>
        entry.kind !== "compaction" && entry.kind !== "compaction-refused" && (compaction === undefined || entry.seq > compaction.throughSeq)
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
      for (const message of sendCopy(entries, size, carry).history) {
        for (const part of message.content) {
          if (part.type === "reasoning") {
            actual.push(part.text);
          }
        }
      }
      expect(actual).toEqual(expected);
    }),
  );
});

test("the copy answers every call after it, in the record's own step order", () => {
  fc.assert(
    fc.property(buddyStepCopies, ({ entries, size, carry }) => {
      const { rest } = visibleEntries(entries);
      const copy = sendCopy(entries, size, carry);
      const parts = copy.history.flatMap((message) => message.content);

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
