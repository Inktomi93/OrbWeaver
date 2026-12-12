// @subject packages/server/src/domain/buddy/substrate/side-turn.ts
// One structured side turn: a reply that never validated retries ONCE with the issues appended, a wire that dropped the
// response format still parses its fenced object, every attempt that answered is counted whether or not it validated,
// and a provider that answers no item for the one-item call reads as a blank reply the turn retries, spending nothing.

import { StructuredOutputError } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import type { BuddyStepUsage } from "#server/domain/buddy/contract/loop.ts";
import { runSideTurn, sideTurnReplyOf } from "#server/domain/buddy/substrate/side-turn.ts";

const LINE_SCHEMA = z.strictObject({ line: z.string().min(1) });
const PROMPT = "Say one line.";
const NO_JSON = "no JSON object found in the reply";

const spent = (tokensIn: number, tokensOut: number): BuddyStepUsage => ({ tokensIn, tokensOut, costUsd: null, costProvenance: "unrecorded" });

test("a wire that drops the response format still answers its fenced object, in one attempt", async () => {
  const prompts: string[] = [];
  const answer = await runSideTurn({ traceName: "buddy-soul", payloadSchema: LINE_SCHEMA, prompt: PROMPT }, (prompt) => {
    prompts.push(prompt);
    return Promise.resolve({ text: 'Sure.\n```json\n{"line":"hello"}\n```', usage: spent(1, 2) });
  });
  expect(answer).toEqual({ ok: true, payload: { line: "hello" }, usage: spent(1, 2) });
  expect(prompts).toStrictEqual([PROMPT]);
});

test("a reply that never validates retries once with the issues and reports the refusal, counting both attempts", async () => {
  const prompts: string[] = [];
  const answer = await runSideTurn({ traceName: "buddy-memory", payloadSchema: LINE_SCHEMA, prompt: PROMPT }, (prompt) => {
    prompts.push(prompt);
    return Promise.resolve({ text: "not json", usage: spent(3, 5) });
  });
  expect(answer.ok).toBe(false);
  expect(answer.usage).toStrictEqual(spent(6, 10));
  if (answer.ok) {
    throw new Error("expected the refusal");
  }
  expect(answer.error).toBeInstanceOf(StructuredOutputError);
  // The retry carries the validation issues after the prompt, and the first attempt sent the prompt alone.
  expect(prompts).toStrictEqual([PROMPT, `${PROMPT}\n\n${NO_JSON}`]);
});

test("an attempt that answered but failed validation still has its spend counted when the retry validates", async () => {
  let attempt = 0;
  const answer = await runSideTurn({ traceName: "buddy-reaction", payloadSchema: LINE_SCHEMA, prompt: PROMPT }, () => {
    attempt += 1;
    return Promise.resolve(attempt === 1 ? { text: "{}", usage: spent(7, 11) } : { text: '{"line":"again"}', usage: spent(2, 3) });
  });
  expect(answer).toEqual({ ok: true, payload: { line: "again" }, usage: spent(9, 14) });
});

test("a provider that answers no item for a one-item call reads as a blank reply, which the turn retries and charges nothing for", async () => {
  // An empty or filtered reply is a real provider outcome, not a broken contract, so it is one more reply that holds no JSON.
  expect(sideTurnReplyOf({ items: [] })).toStrictEqual({ text: "", usage: { tokensIn: null, tokensOut: null, costUsd: null, costProvenance: "unrecorded" } });
  let attempt = 0;
  const answer = await runSideTurn({ traceName: "buddy-reaction", payloadSchema: LINE_SCHEMA, prompt: PROMPT }, () => {
    attempt += 1;
    return Promise.resolve(sideTurnReplyOf({ items: attempt === 1 ? [] : [{ text: '{"line":"kept"}', usage: spent(4, 6) }] }));
  });
  expect(answer).toEqual({ ok: true, payload: { line: "kept" }, usage: spent(4, 6) });
  expect(attempt).toBe(2);
});
