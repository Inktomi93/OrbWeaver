// @subject packages/inference/src/backends/google/usage.ts
// How a Gemini turn's `usageMetadata` becomes its token counts. A tool-use prompt Google bills beside the prompt is
// input, so it adds to the input count. Output is the stated candidates plus any stated thoughts: Google omits the
// thoughts count on a turn that did not think. With no stated candidates, output is the total less the prompt, but
// only when no tool-use prompt hides inside that difference, so a turn with one states no output rather than a wrong one. Entry: the executor's chat turn, Google's stream scripted.
import { expect, test } from "@orb/testkit/node";
import { googleChatTurn } from "./chat-stream.fixtures.ts";

const TEXT_FRAME = { candidates: [{ content: { role: "model", parts: [{ text: "Done." }] } }] };

function finishWith(usageMetadata: Record<string, number>): unknown {
  return { candidates: [{ content: { role: "model", parts: [] }, finishReason: "STOP" }], usageMetadata };
}

test.for([
  {
    label: "a tool-use prompt adds to the input, and the stated candidates and thoughts are the output",
    usage: { promptTokenCount: 9, toolUsePromptTokenCount: 5, candidatesTokenCount: 3, thoughtsTokenCount: 2, totalTokenCount: 19 },
    counts: { tokensIn: 14, tokensOut: 5, reasoningTokens: 2, reasoningTokenProvenance: "measured" },
  },
  {
    label: "a tool-use prompt with no stated candidates leaves the output unstated, never the total less the prompt",
    usage: { promptTokenCount: 9, toolUsePromptTokenCount: 5, totalTokenCount: 17 },
    counts: { tokensIn: 14, tokensOut: null, reasoningTokens: null, reasoningTokenProvenance: "unrecorded" },
  },
  {
    label: "a tool-use prompt beside stated candidates on a turn that did not think makes the candidates the output",
    usage: { promptTokenCount: 100, toolUsePromptTokenCount: 40, candidatesTokenCount: 25, totalTokenCount: 165 },
    counts: { tokensIn: 140, tokensOut: 25, reasoningTokens: null, reasoningTokenProvenance: "unrecorded" },
  },
  {
    label: "with no tool-use prompt and no stated candidates, the output is the total less the prompt",
    usage: { promptTokenCount: 9, totalTokenCount: 12 },
    counts: { tokensIn: 9, tokensOut: 3, reasoningTokens: null, reasoningTokenProvenance: "unrecorded" },
  },
])("$label", async ({ usage, counts }) => {
  const { turn, rejection } = await googleChatTurn([TEXT_FRAME, finishWith(usage)]);
  expect(rejection).toBeUndefined();
  expect(turn?.usage).toMatchObject(counts);
});
