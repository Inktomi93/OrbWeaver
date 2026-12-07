// The structured turn's mechanics: the first balanced object is lifted out of whatever the model wrapped it in, a reply
// that does not validate gets one retry carrying the issues, and a second failure is a typed throw. A batch caller
// counts a turn's own failure and moves past it, and never counts an abort.
// @subject packages/inference/src/roles/structured-turn.ts
// @subject packages/inference/src/plan/json.ts
import { isStructuredTurnFailure, ProviderError, runStructuredTurn, StructuredOutputError } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";

const PAYLOAD = z.strictObject({ name: z.string(), score: z.number() });
const GOOD = { name: "Ambrose", score: 3 };

/** The payload one reply yields on the first attempt, and how many attempts it took. */
async function lifted(reply: string): Promise<{ readonly payload: unknown; readonly attempts: number }> {
  let attempts = 0;
  const payload = await runStructuredTurn({
    payloadSchema: PAYLOAD,
    run: () => {
      attempts += 1;
      return Promise.resolve(reply);
    },
  });
  return { payload, attempts };
}

test.for([
  { wrapper: "bare JSON", reply: JSON.stringify(GOOD) },
  { wrapper: "a markdown fence", reply: `\`\`\`json\n${JSON.stringify(GOOD)}\n\`\`\`` },
  { wrapper: "prose before and after", reply: `Here is the card you asked for: ${JSON.stringify(GOOD)} Hope that helps.` },
  { wrapper: "a thinking preamble", reply: `<think>weighing the options for a while</think>\n${JSON.stringify(GOOD)}` },
])("a reply wrapped in $wrapper still yields its object on the first attempt", async ({ reply }) => {
  const { payload, attempts } = await lifted(reply);
  expect(attempts).toBe(1);
  expect(payload).toMatchObject({ score: 3 });
});

test("a brace in a string value stays part of the string", async () => {
  expect(await lifted('{"name": "Am}brose {the Grey", "score": 3}')).toEqual({ payload: { name: "Am}brose {the Grey", score: 3 }, attempts: 1 });
  expect(await lifted('{"name": "say \\"hi}\\" now", "score": 3}')).toEqual({ payload: { name: 'say "hi}" now', score: 3 }, attempts: 1 });
});

test("a reply with no object gets one retry that says so, and the next reply is lifted", async () => {
  const corrections: (string | undefined)[] = [];
  const summaries: unknown[] = [];
  const payload = await runStructuredTurn({
    payloadSchema: PAYLOAD,
    run: (correction) => {
      corrections.push(correction);
      return Promise.resolve(correction === undefined ? "I cannot decide." : JSON.stringify(GOOD));
    },
    onRetry: (summary) => summaries.push(summary),
  });
  expect(payload).toEqual(GOOD);
  expect(corrections).toEqual([undefined, "no JSON object found in the reply"]);
  // A reply with no object is one failure at the root, so the summary stays shaped like a validation failure.
  expect(summaries).toEqual([{ issueCount: 1, paths: [""] }]);
});

test("an unterminated object is no object", async () => {
  const corrections: (string | undefined)[] = [];
  await expect(
    runStructuredTurn({
      payloadSchema: PAYLOAD,
      run: (correction) => {
        corrections.push(correction);
        return Promise.resolve('{"name": "Ambrose", "score": ');
      },
    }),
  ).rejects.toMatchObject({ name: "StructuredOutputError", issues: "no JSON object found in the reply", raw: '{"name": "Ambrose", "score": ' });
  expect(corrections).toEqual([undefined, "no JSON object found in the reply"]);
});

test("a reply that fails validation retries once with the issues as `path: message`, reports only the failing paths, and returns the second reply's payload", async () => {
  const corrections: (string | undefined)[] = [];
  const summaries: unknown[] = [];
  const payload = await runStructuredTurn({
    payloadSchema: PAYLOAD,
    run: (correction) => {
      corrections.push(correction);
      return Promise.resolve(correction === undefined ? '{"name": 5, "score": "high"}' : JSON.stringify(GOOD));
    },
    onRetry: (summary) => summaries.push(summary),
  });
  expect(payload).toEqual(GOOD);
  expect(corrections).toEqual([undefined, "name: Invalid input: expected string, received number; score: Invalid input: expected number, received string"]);
  // The messages quote the model's own output, so the observability summary carries the paths and a count alone.
  expect(summaries).toEqual([{ issueCount: 2, paths: ["name", "score"] }]);
});

test("a first reply that validates runs once and reports no retry", async () => {
  const summaries: unknown[] = [];
  let attempts = 0;
  const payload = await runStructuredTurn({
    payloadSchema: PAYLOAD,
    run: () => {
      attempts += 1;
      return Promise.resolve(JSON.stringify(GOOD));
    },
    onRetry: (summary) => summaries.push(summary),
  });
  expect([payload, attempts, summaries]).toEqual([GOOD, 1, []]);
});

test("a second reply that fails too throws the typed error carrying its issues and its raw text, after exactly two attempts", async () => {
  let attempts = 0;
  const failure = await runStructuredTurn({
    payloadSchema: PAYLOAD,
    run: () => {
      attempts += 1;
      return Promise.resolve(attempts === 1 ? '{"name": "Ambrose"}' : '{"name": "Ambrose", "score": "none"}');
    },
  }).catch((error: unknown) => error);
  expect(attempts).toBe(2);
  expect(failure).toBeInstanceOf(StructuredOutputError);
  expect(failure).toMatchObject({
    issues: "score: Invalid input: expected number, received string",
    raw: '{"name": "Ambrose", "score": "none"}',
    message: "structured output failed validation after one retry: score: Invalid input: expected number, received string",
  });
});

test("a batch counts a turn's own failures and never an abort or a stray throw", () => {
  const failure = (kind: ConstructorParameters<typeof ProviderError>[0]["kind"]): ProviderError => new ProviderError({ kind, retryable: false, message: "x" });
  expect(isStructuredTurnFailure(new StructuredOutputError("score: bad", "{}"))).toBe(true);
  expect(isStructuredTurnFailure(failure("server"))).toBe(true);
  expect(isStructuredTurnFailure(failure("aborted"))).toBe(false);
  expect(isStructuredTurnFailure(new Error("disk full"))).toBe(false);
});
