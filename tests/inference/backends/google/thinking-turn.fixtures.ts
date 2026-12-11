// One native Gemini turn on a model's curated facts, the thinking half of its body and the reasoning planner's warnings.
import type { ResolvedWarning } from "@orb/contracts/inference";
import { WARNING_CODE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ChatResult } from "@orb/inference";
import { textPart } from "@orb/inference";
import { nonEmpty } from "@orb/testkit/iso";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { recordRequest, transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

export const THOUGHT = "Weighing the two readings.";
// The codes the reasoning planner can raise on these turns; another planner's notes are not this suite's subject.
const REASONING_CODES: readonly ResolvedWarning["code"][] = [
  WARNING_CODE.effortDropped,
  WARNING_CODE.effortClamped,
  WARNING_CODE.reasoningMandatoryClamp,
  WARNING_CODE.effortMayFillOutputCap,
  WARNING_CODE.reasoningBudgetClamped,
];
/** Where the native body carries the thinking settings. */
export const THINKING_CONFIG = ["generationConfig", "thinkingConfig"];
const THINKING_FRAME = {
  candidates: [{ content: { role: "model", parts: [{ text: THOUGHT, thought: true }, { text: "Done." }] }, finishReason: "STOP" }],
};

export interface SentTurn {
  readonly body: RecordedRequest["body"];
  readonly turn: ChatResult;
  /** The reasoning planner's warning codes on the turn, in order. */
  readonly warnings: readonly ResolvedWarning["code"][];
}

/** One native Gemini turn on `model`'s curated facts: the body the wire sent and the turn it produced. */
export async function geminiTurn(model: string, params: UserIntent): Promise<SentTurn> {
  const recorded: RecordedRequest[] = [];
  await using root = await createRuntimeRoot({
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "GET") {
        return Response.json({ models: [] });
      }
      recorded.push(await recordRequest(request));
      return new Response(`data: ${JSON.stringify(THINKING_FRAME)}\n\n`, { headers: { "content-type": "text/event-stream" } });
    },
  });
  const connection = await wireConnection(root, { task: "chat", providerId: "google", model });
  const turn = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params,
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [{ role: "user", content: [textPart("Hello.")] }],
  });
  const [sent] = nonEmpty(recorded);
  const warnings = turn.events.flatMap((event) => (event.kind === "warning" && REASONING_CODES.includes(event.code) ? [event.code] : []));
  return { body: sent.body, turn, warnings };
}
