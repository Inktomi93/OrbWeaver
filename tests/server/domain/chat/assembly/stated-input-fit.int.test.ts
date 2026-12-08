// @subject packages/server/src/domain/chat/assembly/history-budget.ts
// A model that states its input cap accepts that many prompt tokens whatever reply the preset asks for. With the
// preset's reply set below the model's own output cap, the window alone would let the fit pack 977,808 tokens into a
// model that takes 922,000; the budget reads the stated cap and trims at 913,808 instead.

import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { DEFAULT_PROMPT_CONFIG } from "@orb/contracts/preset";
import { makePromptConfig } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot } from "@orb/testkit/node/composed";
import { CORPUS_PROVIDER_ENDPOINT, CORPUS_TEXT_MODEL } from "@orb/testkit/node/composed";
import { textRoom } from "../scenario-physical.ts";

const WINDOW = 1_050_000;
const INPUT = 922_000;
const MODEL_OUTPUT = 128_000;
const ASKED_OUTPUT = 64_000;
const ROOM = 913_808;

/** A Custom OpenAI-compatible connection whose user states the vendor's pair, bound to chat. */
async function bindStatedInput(h: ChatRoot): Promise<void> {
  const connection = await h.caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    label: "Stated input",
    declared: {
      kind: "generation",
      server: { detectServer: false },
      generation: {
        context: { window: WINDOW, maxInputTokens: INPUT },
        output: { maxTokens: { min: 1, max: MODEL_OUTPUT } },
      },
    },
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
}

test("the fit trims at the model's stated input cap, not at the window less a smaller reply", async () => {
  await using h = await textRoom([], {
    promptConfig: makePromptConfig({ params: { ...DEFAULT_PROMPT_CONFIG.params, maxOutputTokens: ASKED_OUTPUT } }),
  });
  await bindStatedInput(h);

  const fit = await h.caller.chat.previewContextFit({ chatId: h.chatId });
  if ("unbound" in fit) {
    throw new Error("The room lost its chat binding");
  }
  expect(fit.limit).toEqual({ kind: "window", tokens: WINDOW, source: "declared" });
  expect(fit.reserveOutputTokens).toBe(ASKED_OUTPUT);
  expect(fit.ceilingTokens).toBe(ROOM);
});
