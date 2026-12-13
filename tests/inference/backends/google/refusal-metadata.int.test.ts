// @subject packages/inference/src/backends/google/refusal.ts
// A blocked Google turn arrives as an empty reply, and the vendor said why: a PROMPT block carries
// `promptFeedback.blockReason` with the prompt's safety ratings; a CANDIDATE block carries the candidates'
// `finishReason`, `finishMessage` and `safetyRatings`. The SDK already lands all of it on the `finish` part's
// `providerMetadata.google`; the refusal event must carry the vendor's own words onto the turn record instead
// of the bare `content-filter` with `explanation: null` that the old runner emitted.
import type { ChatEvent, ChatResult } from "@orb/inference";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { googleChatTurn } from "./chat-stream.fixtures.ts";

type RefusalEvent = Extract<ChatEvent, { readonly kind: "refusal" }>;

const TEXT_FRAME = { candidates: [{ content: { role: "model", parts: [{ text: "Half." }] } }] };
const STOP_FRAME = {
  candidates: [{ content: { role: "model", parts: [] }, finishReason: "STOP" }],
  usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 3, totalTokenCount: 12 },
};

// A PROMPT block: no candidate at all, the refusal and its ratings ride `promptFeedback`.
const PROMPT_BLOCK = [
  {
    promptFeedback: {
      blockReason: "SAFETY",
      safetyRatings: [{ category: "HARM_CATEGORY_DANGEROUS_CONTENT", probability: "HIGH", blocked: true }],
    },
  },
];

// A CANDIDATE block: the finish reason and the vendor's own sentence ride the candidate.
const CANDIDATE_BLOCK = [
  {
    candidates: [
      {
        finishReason: "SAFETY",
        finishMessage: "The response was blocked.",
        safetyRatings: [{ category: "HARM_CATEGORY_HARASSMENT", probability: "MEDIUM", blocked: true }],
      },
    ],
  },
];

// An IMAGE block: the SDK normalises IMAGE_PROHIBITED_CONTENT to `other`, so only the vendor's own finish reason says
// the turn was blocked.
const IMAGE_BLOCK = [{ candidates: [{ finishReason: "IMAGE_PROHIBITED_CONTENT", finishMessage: "Image blocked." }] }];

// Google's own words for "no picture, and no policy reason".
const NO_IMAGE = [{ candidates: [{ finishReason: "NO_IMAGE" }] }];

function refusalOf(turn: ChatResult, label: string): RefusalEvent {
  const found = turn.events.find((event): event is RefusalEvent => event.kind === "refusal");
  if (found === undefined) {
    throw new Error(`${label}: the turn carried no refusal event`);
  }
  return found;
}

test("a prompt block reaches the turn record with the vendor's block reason and safety category", async () => {
  const { turn, rejection } = await googleChatTurn(PROMPT_BLOCK);
  expect(rejection).toBeUndefined();
  if (turn === undefined) {
    throw new Error("the blocked turn did not resolve");
  }
  expect(turn.reply, "the premise: a blocked turn carries no reply").toBe("");
  expect(turn.finishReason).toBe("filter");
  const refusal = refusalOf(turn, "prompt block");
  expect(refusal.category).toBe("SAFETY");
  expect(refusal.model).toBe("gemini-3.8-flash");
  expect(refusal.explanation).toBe("safety: HARM_CATEGORY_DANGEROUS_CONTENT:HIGH (blocked); the candidate or prompt was flagged for safety");
});

test("a candidate block names the vendor's own sentence and the candidate's safety rating", async () => {
  const { turn, rejection } = await googleChatTurn(CANDIDATE_BLOCK);
  expect(rejection).toBeUndefined();
  if (turn === undefined) {
    throw new Error("the blocked turn did not resolve");
  }
  expect(turn.reply, "the premise: a blocked turn carries no reply").toBe("");
  const refusal = refusalOf(turn, "candidate block");
  expect(refusal.category).toBe("SAFETY");
  expect(refusal.explanation).toBe(
    "The response was blocked.; safety: HARM_CATEGORY_HARASSMENT:MEDIUM (blocked); the candidate or prompt was flagged for safety",
  );
});

// Positive control: the same harness on an unblocked tape produces no refusal, so the cases above read the
// block metadata and not a refusal this runner manufactures for every turn.
test("an unblocked turn carries no refusal event", async () => {
  const { turn } = await googleChatTurn([TEXT_FRAME, STOP_FRAME]);
  expect(turn?.finishReason).toBe("stop");
  expect(present(turn).events).not.toContainEqual(expect.objectContaining({ kind: "refusal" }));
});

test("an image block the SDK files under `other` still reaches the turn record as a refusal naming the vendor's reason", async () => {
  const { turn, rejection } = await googleChatTurn(IMAGE_BLOCK);
  expect(rejection).toBeUndefined();
  if (turn === undefined) {
    throw new Error("the blocked turn did not resolve");
  }
  expect(turn.reply, "the premise: a blocked turn carries no reply").toBe("");
  expect(turn.finishReason).toBe("filter");
  const refusal = refusalOf(turn, "image block");
  expect(refusal.category).toBe("IMAGE_PROHIBITED_CONTENT");
  expect(refusal.explanation).toBe("Image blocked.; the generated image held prohibited content");
});

// Whether each finish reason Google documents refuses the turn. A reason the backend's table does not know keeps what
// the SDK made of it: `FUTURE_REASON` normalises to `other`, which is no refusal.
const REFUSES = {
  ["FINISH_REASON_UNSPECIFIED"]: false,
  ["BLOCK_REASON_UNSPECIFIED"]: false,
  ["STOP"]: false,
  ["MAX_TOKENS"]: false,
  ["CONTINUATION"]: false,
  ["SAFETY"]: true,
  ["RECITATION"]: true,
  ["LANGUAGE"]: true,
  ["OTHER"]: false,
  ["BLOCKLIST"]: true,
  ["PROHIBITED_CONTENT"]: true,
  ["SPII"]: true,
  ["MALFORMED_FUNCTION_CALL"]: false,
  ["IMAGE_SAFETY"]: true,
  ["IMAGE_PROHIBITED_CONTENT"]: true,
  ["IMAGE_OTHER"]: false,
  ["NO_IMAGE"]: false,
  ["IMAGE_RECITATION"]: true,
  ["UNEXPECTED_TOOL_CALL"]: false,
  ["TOO_MANY_TOOL_CALLS"]: false,
  ["MISSING_THOUGHT_SIGNATURE"]: false,
  ["MALFORMED_RESPONSE"]: false,
  ["ESCALATION"]: true,
  ["PUP_LIMITED_DISABLED"]: true,
  ["FUTURE_REASON"]: false,
} as const;
const NO_BLOCK_WORDS = "the provider gave no block words (promptFeedback, safetyRatings, finishReason, finishMessage inspected)";

test.for(Object.entries(REFUSES))("a candidate finishing %s with no words refuses the turn: %s", async ([reason, refuses]) => {
  const { turn } = await googleChatTurn([{ candidates: [{ finishReason: reason }] }]);
  const refusals = turn?.events.filter((event): event is RefusalEvent => event.kind === "refusal") ?? [];
  // The table's own reason text follows the no-words sentence; its wording is the table's, so only its presence is pinned.
  expect(refusals.map(({ category }) => category)).toEqual(refuses ? [reason] : []);
  for (const { explanation } of refusals) {
    expect(explanation).toMatch(new RegExp(`^${RegExp.escape(NO_BLOCK_WORDS)}; .+`));
  }
});

// Each blocking reason says why in its own words, so a reason whose text was copied from another's reads as the other.
test("every blocking finish reason's explanation is its own", async () => {
  const blocking = Object.entries(REFUSES).flatMap(([reason, refuses]) => (refuses ? [reason] : []));
  const explanations = await Promise.all(
    blocking.map(async (reason) => {
      const { turn } = await googleChatTurn([{ candidates: [{ finishReason: reason }] }]);
      return turn?.events.find((event): event is RefusalEvent => event.kind === "refusal")?.explanation;
    }),
  );
  expect(blocking.length, "the premise: the table blocks more than one reason").toBeGreaterThan(1);
  expect(explanations).not.toContain(undefined);
  expect(explanations).not.toContain(null);
  expect(new Set(explanations).size).toBe(blocking.length);
});

// The SDK files a prompt blocked as OTHER under `content-filter`, so the turn is refused although the table's OTHER verdict is no
// block: the explanation states only what the vendor said, never the verdict's "nothing says the turn was refused".
test("a prompt blocked as OTHER is a refusal whose explanation does not say nothing refused it", async () => {
  const { turn } = await googleChatTurn([{ promptFeedback: { blockReason: "OTHER" } }]);
  const refusals = turn?.events.filter((event): event is RefusalEvent => event.kind === "refusal") ?? [];
  expect(refusals.map(({ category, explanation }) => ({ category, explanation }))).toEqual([{ category: "OTHER", explanation: NO_BLOCK_WORDS }]);
});

// Positive control for the case above: a finish reason the table calls "not a block" stays an unrefused turn, so the
// refusal there comes from the block verdict and not from every unusual finish.
test("a finish reason that is not a block carries no refusal event", async () => {
  const { turn } = await googleChatTurn(NO_IMAGE);
  expect(turn?.finishReason).toBe("other");
  expect(present(turn).events).not.toContainEqual(expect.objectContaining({ kind: "refusal" }));
});
