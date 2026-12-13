// @subject packages/inference/src/contract/chat.ts
import type { NormalizedFinishReason, Wire } from "@orb/contracts/inference";

import { NORMALIZED_FINISH_REASONS, WIRE } from "@orb/contracts/inference";

import { expect } from "@orb/testkit/node";

import type { ANTHROPIC_STOP_WORDS } from "#inference/contract/chat.ts";
import type { ChatScript } from "./runtime.fixtures.ts";

import { CONFORMANCE_CHAT_ROUTES, cellTest, driveChat } from "./runtime.fixtures.ts";

const BASE: Omit<ChatScript, "stop"> = { deltas: ["done"], tokensIn: 9, tokensOut: 4 };

function mappedStopFor(wire: Wire): string {
  if (wire === WIRE.googleGenerativeAi) {
    return "STOP";
  }
  return wire === WIRE.openaiCompat ? "stop" : "end_turn";
}

const UNRECOGNISED_STOP = "orb_unrecognised_stop_word";

const LEGITIMATE_OTHER_STOP = "error";

// The Messages API's stop words, which a router passes through on an OpenAI-compatible route for Claude ids. Each folds as
// it does on the Anthropic wires, so one Claude turn records one finish whichever route carried it.
const PASSED_THROUGH_STOPS = {
  ["end_turn"]: "stop",
  ["stop_sequence"]: "stop",
  ["max_tokens"]: "length",
  ["model_context_window_exceeded"]: "length",
  ["tool_use"]: "tool",
  refusal: "filter",
  ["pause_turn"]: "other",
} as const satisfies Record<keyof typeof ANTHROPIC_STOP_WORDS, NormalizedFinishReason>;

for (const route of CONFORMANCE_CHAT_ROUTES) {
  const { wire } = route;
  cellTest(route, "chat", "a recognised stop word folds through the SHARED map and the raw word survives beside it", async () => {
    const raw = mappedStopFor(wire);
    const { turn } = await driveChat(route, { script: { ...BASE, stop: raw } });
    expect(NORMALIZED_FINISH_REASONS, "the normalized value is inside the closed vocabulary").toContain(turn.finishReason);
    expect(turn.finishReason, `"${raw}" is a normal termination on every wire`).toBe("stop");
    expect(turn.stopReason, "the provider's own word rides beside the normalized one as provenance").toBe(raw);
  });

  cellTest(route, "chat", "an UNRECOGNISED stop word lands on the NAMED `other` arm, never null and never raw", async () => {
    const { turn } = await driveChat(route, { script: { ...BASE, stop: UNRECOGNISED_STOP } });
    expect(turn.finishReason, "an unknown word is `other`, not absence").toBe("other");
    expect(turn.finishReason, "the raw word never becomes the normalized value").not.toBe(UNRECOGNISED_STOP);
    expect(turn.stopReason, "and the unknown word is still recoverable").toBe(UNRECOGNISED_STOP);
  });

  cellTest(route, "chat", "a LEGITIMATE `other` finish is a real termination — the synthesized-finish guard must not eat it", async () => {
    // The negative control for `backends/language-model/stream.ts::isSynthesizedFinish`. A provider that genuinely ends a
    // turn on `error` carries its raw word AND its token counts; the guard fires only when BOTH are absent.
    // If this arm ever reds, the truncation guard has started rejecting real terminations, which is a worse
    // defect than the one it was added to close.
    const { turn } = await driveChat(route, { script: { ...BASE, stop: LEGITIMATE_OTHER_STOP } });
    expect(turn.finishReason, "a mapped-to-other word is still `other`").toBe("other");
    expect(turn.stopReason, "and it is a real termination, not a truncation").toBe(LEGITIMATE_OTHER_STOP);
    expect(turn.usage.tokensOut, "a real termination still reports its tokens").toBe(BASE.tokensOut);
  });

  if (wire === WIRE.openaiCompat) {
    for (const [raw, finish] of Object.entries(PASSED_THROUGH_STOPS)) {
      cellTest(route, "chat", `an Anthropic stop word ${raw} a router passes through folds to ${finish}, as the Anthropic wires fold it`, async () => {
        const { turn } = await driveChat(route, { script: { ...BASE, stop: raw } });
        expect({ finish: turn.finishReason, stop: turn.stopReason }).toEqual({ finish, stop: raw });
      });
    }
  }
}
