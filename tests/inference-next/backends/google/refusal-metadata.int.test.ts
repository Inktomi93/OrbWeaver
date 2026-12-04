// @subject packages/inference/src/backends/google/refusal.ts
// A blocked Google turn arrives as an empty reply, and the vendor said why: a PROMPT block carries
// `promptFeedback.blockReason` with the prompt's safety ratings; a CANDIDATE block carries the candidates'
// `finishReason`, `finishMessage` and `safetyRatings`. The SDK already lands all of it on the `finish` part's
// `providerMetadata.google`; the refusal event must carry the vendor's own words onto the turn record instead
// of the bare `content-filter` with `explanation: null` that the old runner emitted.
import type { ChatEvent, ChatResult } from "@orb/inference-next";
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
  expect(refusal.model).toBe("gemini-3-flash");
  expect(refusal.explanation).toBe("safety: HARM_CATEGORY_DANGEROUS_CONTENT:HIGH (blocked)");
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
  expect(refusal.explanation).toBe("The response was blocked.; safety: HARM_CATEGORY_HARASSMENT:MEDIUM (blocked)");
});

// Positive control: the same harness on an unblocked tape produces no refusal, so the cases above read the
// block metadata and not a refusal this runner manufactures for every turn.
test("an unblocked turn carries no refusal event", async () => {
  const { turn } = await googleChatTurn([TEXT_FRAME, STOP_FRAME]);
  expect(turn?.finishReason).toBe("stop");
  expect(turn?.events.filter((event) => event.kind === "refusal")).toEqual([]);
});
