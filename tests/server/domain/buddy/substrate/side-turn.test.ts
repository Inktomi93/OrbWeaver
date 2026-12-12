// @subject packages/server/src/domain/buddy/substrate/side-turn.ts
// One structured side turn: a reply that never validated retries ONCE with the issues appended, a wire that dropped the
// response format still parses its fenced object, every attempt that answered is counted whether or not it validated,
// and an empty reply, the blank item the side-gen funnel answers, is retried and charged what it spent.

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

test("an empty reply is a blank one the turn retries, and the tokens it spent are charged with the retry's", async () => {
  // The side-gen funnel answers an empty reply as an item whose trimmed text is "", carrying the usage it spent.
  let attempt = 0;
  const answer = await runSideTurn({ traceName: "buddy-reaction", payloadSchema: LINE_SCHEMA, prompt: PROMPT }, () => {
    attempt += 1;
    const text = attempt === 1 ? "" : '{"line":"kept"}';
    return Promise.resolve(sideTurnReplyOf({ items: [{ text, usage: attempt === 1 ? spent(4, 1) : spent(5, 6) }] }));
  });
  expect(answer).toEqual({ ok: true, payload: { line: "kept" }, usage: spent(9, 7) });
  expect(attempt).toBe(2);
});
