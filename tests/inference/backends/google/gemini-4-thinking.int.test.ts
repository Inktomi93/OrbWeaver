// Gemini 4 thinks at the effort the user picks and shows a thought summary: the curated rows state each model's levels,
// the native wire sends that level beside `includeThoughts`, and a level the model lacks drops by name instead of a 400.
// A stated effort above `high` beside a reply cap it can fill with thinking carries a note on the turn.
// @subject packages/inference/src/capability/sources/curated/google.ts
// @subject packages/inference/src/plan/reasoning.ts
// @subject packages/inference/src/backends/google/chat.ts
import type { Capability, GenerationCapability, ResolvedWarning } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, WARNING_CODE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ChatResult } from "@orb/inference";
import { textPart } from "@orb/inference";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { recordRequest, transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

const THOUGHT = "Weighing the two readings.";
// The codes the reasoning planner can raise on these turns; another planner's notes are not this suite's subject.
const REASONING_CODES: readonly ResolvedWarning["code"][] = [
  WARNING_CODE.effortDropped,
  WARNING_CODE.effortClamped,
  WARNING_CODE.reasoningMandatoryClamp,
  WARNING_CODE.effortMayFillOutputCap,
];
// Where the native body carries the thinking settings.
const THINKING_CONFIG = ["generationConfig", "thinkingConfig"];
const THINKING_FRAME = {
  candidates: [{ content: { role: "model", parts: [{ text: THOUGHT, thought: true }, { text: "Done." }] }, finishReason: "STOP" }],
};

function generation(capability: Capability): GenerationCapability {
  if (capability.kind !== "generation") {
    throw new Error(`the connection resolved as ${capability.kind}`);
  }
  return capability.generation;
}

interface SentTurn {
  readonly body: RecordedRequest["body"];
  readonly turn: ChatResult;
  /** The reasoning planner's warning codes on the turn, in order. */
  readonly warnings: readonly ResolvedWarning["code"][];
}

/** One native Gemini turn on `model`'s curated facts: the body the wire sent and the turn it produced. */
async function geminiTurn(model: string, params: UserIntent): Promise<SentTurn> {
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

test("Gemini 4 reasons by effort level: xhigh on Neon and Hydrogen only, never minimal, and never off", async () => {
  await using root = await createRuntimeRoot({ providerFetch: () => Promise.resolve(Response.json({ models: [] })) });
  const reasoningOf = async (model: string): Promise<GenerationCapability["reasoning"]> =>
    generation((await wireConnection(root, { task: "chat", providerId: "google", model })).capability).reasoning;

  const neon = await reasoningOf("gemini-4-neon");
  expect(neon).toMatchObject({ mode: "effort", enabled: true, mandatory: true, replay: "signed", defaultEffort: "high" });
  expect(neon.effortLevels?.toSorted()).toEqual(["high", "low", "medium", "xhigh"]);
  expect((await reasoningOf("gemini-4-hydrogen")).effortLevels).toContain("xhigh");
  const carbon = await reasoningOf("gemini-4-carbon");
  expect(carbon).toMatchObject({ mode: "effort", mandatory: true, defaultEffort: "medium" });
  expect(carbon.effortLevels?.toSorted()).toEqual(["high", "low", "medium"]);
});

test("Google's OpenAI-compatible layer states the same Gemini 4 levels and defaults, with no reasoning replay", async () => {
  await using root = await createRuntimeRoot({ providerFetch: () => Promise.resolve(Response.json({ data: [] })) });
  const reasoningOf = async (model: string): Promise<GenerationCapability["reasoning"]> =>
    generation((await wireConnection(root, { task: "chat", providerId: CUSTOM_OPENAI_PROVIDER_ID, model })).capability).reasoning;

  const neon = await reasoningOf("gemini-4-neon");
  expect(neon).toMatchObject({ mode: "effort", mandatory: true, replay: "none", defaultEffort: "high" });
  expect(neon.effortLevels?.toSorted()).toEqual(["high", "low", "medium", "xhigh"]);
  const carbon = await reasoningOf("gemini-4-carbon");
  expect(carbon).toMatchObject({ mode: "effort", mandatory: true, replay: "none", defaultEffort: "medium" });
  expect(carbon.effortLevels?.toSorted()).toEqual(["high", "low", "medium"]);
});

test("the effort the user picks reaches the Gemini 4 wire as its thinkingLevel, with the thought summary on", async () => {
  const neon = await geminiTurn("gemini-4-neon", { effort: "xhigh" });
  expect(neon.body).toHaveProperty(THINKING_CONFIG, { includeThoughts: true, thinkingLevel: "xhigh" });
  expect(neon.turn.appliedEffort).toBe("xhigh");
  expect(neon.turn.reasoning).toBe(THOUGHT);
  expect(neon.warnings).toEqual([]);

  // No pick still names the model's default level, so the summary shows on an untouched preset too.
  const untouched = await geminiTurn("gemini-4-neon", {});
  expect(untouched.body).toHaveProperty(THINKING_CONFIG, { includeThoughts: true, thinkingLevel: "high" });

  // Carbon answers 400 to xhigh: the pick runs at Carbon's top level, high, and says so, summary on.
  const carbon = await geminiTurn("gemini-4-carbon", { effort: "xhigh" });
  expect(carbon.body).toHaveProperty(THINKING_CONFIG, { includeThoughts: true, thinkingLevel: "high" });
  expect(carbon.warnings).toEqual([WARNING_CODE.effortClamped]);

  // An off pick on a model that always thinks runs at its lowest level instead of a budget it ignores.
  const off = await geminiTurn("gemini-4-hydrogen", { effort: "none" });
  expect(off.body).toHaveProperty(THINKING_CONFIG, { includeThoughts: true, thinkingLevel: "low" });
  expect(off.warnings).toEqual([WARNING_CODE.reasoningMandatoryClamp]);
});

test("a preset that hides reasoning asks Gemini 4 for no thoughts", async () => {
  const hidden = await geminiTurn("gemini-4-neon", { effort: "high", thinkingDisplay: "omitted" });
  expect(hidden.body).toHaveProperty(THINKING_CONFIG, { includeThoughts: false, thinkingLevel: "high" });
  expect(hidden.warnings).toEqual([]);
});

test("an effort above high beside a reply cap its thinking can fill carries a note, and the pick still rides", async () => {
  const small = await geminiTurn("gemini-4-neon", { effort: "xhigh", maxOutputTokens: 2048 });
  expect(small.body).toHaveProperty(THINKING_CONFIG, { includeThoughts: true, thinkingLevel: "xhigh" });
  expect(small.body["generationConfig"]).toMatchObject({ maxOutputTokens: 2048 });
  expect(small.warnings).toEqual([WARNING_CODE.effortMayFillOutputCap]);

  // Controls: the same cap at the model's own level, and the same pick with room to spare, say nothing.
  expect((await geminiTurn("gemini-4-neon", { effort: "high", maxOutputTokens: 2048 })).warnings).toEqual([]);
  expect((await geminiTurn("gemini-4-neon", { effort: "xhigh", maxOutputTokens: 60_000 })).warnings).toEqual([]);
});
