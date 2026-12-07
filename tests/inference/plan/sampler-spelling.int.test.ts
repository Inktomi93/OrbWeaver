// A preset's one meaning per sampler reaches each server in that server's own spelling: an off the server already runs is
// left out, an off or "whole context" takes the server's value, a value past the server's hard range rides at its end
// with a warning that names the knob and the number, and a meaning a server cannot spell is dropped by name. Each case
// runs a chat turn against the curated row of a real server kind, or a Custom connection that declares its own spelling.
// @subject packages/inference/src/plan/sampling.ts
import type { DeclaredCapability, ProviderId, ResolvedWarning } from "@orb/contracts/inference";
import { declaredCapabilitySchema, providerIdSchema, WARNING_CODE, WHOLE_CONTEXT_WINDOW } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ChatEvent } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { openAiServer } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, wireConnection } from "../roles/runtime.fixtures.ts";

const LLAMA_CPP = providerIdSchema.parse("llama-cpp");
const KOBOLDCPP = providerIdSchema.parse("koboldcpp");
const CUSTOM = providerIdSchema.parse("custom-openai");

interface Sent {
  readonly body: RecordedRequest["body"];
  readonly warnings: readonly ResolvedWarning[];
}

function warningsOf(events: readonly ChatEvent[]): ResolvedWarning[] {
  return events.flatMap((event) => (event.kind === "warning" ? [event] : []));
}

/** One chat turn on a connection to `providerId`'s server; the body the server received and the turn's warnings. */
async function send(providerId: ProviderId, params: UserIntent, declared?: DeclaredCapability): Promise<Sent> {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({}));
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const connection = await wireConnection(root, {
    api: "chat-completions",
    task: "chat",
    providerId,
    model: "spelling-model",
    ...(declared === undefined ? { declaredFeatures: {} } : { declared }),
  });
  const turn = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    api: "chat-completions",
    connection,
    params,
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [{ role: "user", content: [{ type: "text", text: "Hello." }] }],
  });
  const [first] = recorded;
  if (first === undefined) {
    throw new Error("the turn reached no endpoint");
  }
  return { body: first.body, warnings: warningsOf(turn.events) };
}

/** A Custom connection that says its server takes top-k, min-p and the DRY breakers, and spells them its own way: top-k
 *  off as `-1` (vLLM's older and Aphrodite's spelling), min-p in hundredths, and the breakers as one JSON string. */
const OWN_SPELLING = declaredCapabilitySchema.parse({
  kind: "generation",
  server: { detectServer: false },
  generation: {
    sampling: { temperature: { min: 0, max: 2 }, topK: { min: -1, max: 200 }, minP: { min: 0, max: 1 }, drySequenceBreakers: true },
    samplerSpellings: { topK: { off: -1 }, minP: { scale: 0.01 }, drySequenceBreakers: { format: "json-string" } },
  },
});

function droppedKnobs(warnings: readonly ResolvedWarning[]): readonly (string | undefined)[] {
  return warnings.flatMap((warning) => (warning.code === WARNING_CODE.samplingKnobDropped ? [warning.knob] : []));
}

test("a preset's top-k off reaches each server in its own spelling", async () => {
  const llama = await send(LLAMA_CPP, { topK: 0 });
  expect(llama.body["top_k"]).toBe(0);

  const own = await send(CUSTOM, { topK: 0, minP: 0.05, drySequenceBreakers: ["\n", ":"] }, OWN_SPELLING);
  expect(own.body["top_k"]).toBe(-1);
  expect(own.body["min_p"]).toBeCloseTo(0.0005);
  expect(own.body["dry_sequence_breakers"]).toBe(JSON.stringify(["\n", ":"]));
  // Control: a top-k on the scale rides as the preset states it.
  expect((await send(CUSTOM, { topK: 40 }, OWN_SPELLING)).body["top_k"]).toBe(40);
});

test("an off the server already runs is left out, and an off it does not run is sent", async () => {
  // KoboldCpp runs min-p and the repetition penalty off when the body leaves them unset.
  const kobold = await send(KOBOLDCPP, { minP: 0, repetitionPenalty: 1, topK: 0 });
  expect(kobold.body).not.toHaveProperty("min_p");
  expect(kobold.body).not.toHaveProperty("repetition_penalty");
  expect(kobold.body).not.toHaveProperty("rep_pen");
  // Its top-k runs at 100 unless sent, so the off rides.
  expect(kobold.body["top_k"]).toBe(0);
  // Control: a value that is not off rides.
  expect((await send(KOBOLDCPP, { minP: 0.1 })).body["min_p"]).toBe(0.1);
  // llama.cpp's defaults are its launch flags', which the row does not state, so the off rides there.
  expect((await send(LLAMA_CPP, { minP: 0 })).body["min_p"]).toBe(0);
});

test("a whole-context penalty window reaches each server in its own spelling, and a server with none drops it by name", async () => {
  const params = { repetitionPenaltyRange: WHOLE_CONTEXT_WINDOW, dryPenaltyLastN: WHOLE_CONTEXT_WINDOW } satisfies UserIntent;
  const kobold = await send(KOBOLDCPP, params);
  // KoboldCpp clamps the repetition window to the context, so its largest count is the whole context, and it reads a DRY
  // window of 0 as the whole context.
  expect(kobold.body["rep_pen_range"]).toBe(2_147_483_647);
  expect(kobold.body["dry_penalty_last_n"]).toBe(0);
  expect(droppedKnobs(kobold.warnings)).toEqual([]);

  // llama.cpp refuses -1 on both windows and has no other spelling.
  const llama = await send(LLAMA_CPP, params);
  expect(llama.body).not.toHaveProperty("repeat_last_n");
  expect(llama.body).not.toHaveProperty("dry_penalty_last_n");
  expect(droppedKnobs(llama.warnings)).toEqual(["repetitionPenaltyRange", "dryPenaltyLastN"]);

  // KoboldCpp has no off for its DRY window, because 0 is the whole context there.
  const koboldOff = await send(KOBOLDCPP, { dryPenaltyLastN: 0 });
  expect(koboldOff.body).not.toHaveProperty("dry_penalty_last_n");
  expect(droppedKnobs(koboldOff.warnings)).toEqual(["dryPenaltyLastN"]);
});

test("a value past the server's hard range rides at its end, and the turn says which knob and what rode", async () => {
  const clamped = await send(LLAMA_CPP, { temperature: 7 });
  expect(clamped.body["temperature"]).toBe(5);
  expect(clamped.warnings.filter((warning) => warning.code === WARNING_CODE.samplingKnobClamped)).toMatchObject([{ knob: "temperature", value: 5 }]);

  // Control: a value inside the range rides unchanged and raises no clamp.
  const inside = await send(LLAMA_CPP, { temperature: 1.2 });
  expect(inside.body["temperature"]).toBe(1.2);
  expect(inside.warnings.filter((warning) => warning.code === WARNING_CODE.samplingKnobClamped)).toEqual([]);
});
