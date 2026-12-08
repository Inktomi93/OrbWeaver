// A preset's one meaning per sampler reaches each server in that server's own spelling: an off the server already runs
// (its protocol's default, or a stated one) is left out with no warning, and an off it states no spelling for on a knob it
// takes and runs on, or does not know to run off, is left out and named; an off or "whole context" takes the server's value; a value
// past the server's hard range rides at its end with a warning that names the knob and the number; and a "whole
// context" a server states no spelling for is dropped by name. Each case runs a chat turn against the curated row of a
// real server kind, or a Custom connection that declares its own spelling.
// @subject packages/inference/src/plan/sampling.ts
import type { DeclaredCapability, GenerationCapability, ProviderId, ResolvedWarning } from "@orb/contracts/inference";
import {
  CUSTOM_OPENAI_PROVIDER_ID,
  declaredCapabilitySchema,
  NANOGPT_PROVIDER_ID,
  providerIdSchema,
  WARNING_CODE,
  WHOLE_CONTEXT_WINDOW,
} from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ChatEvent } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { openAiServer, recordRequest, transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, wireConnection } from "../roles/runtime.fixtures.ts";

const LLAMA_CPP = providerIdSchema.parse("llama-cpp");
const KOBOLDCPP = providerIdSchema.parse("koboldcpp");
const OLLAMA = providerIdSchema.parse("ollama");
const LM_STUDIO = providerIdSchema.parse("lm-studio");
const CUSTOM = providerIdSchema.parse(CUSTOM_OPENAI_PROVIDER_ID);
const NANOGPT = providerIdSchema.parse(NANOGPT_PROVIDER_ID);

interface Sent {
  readonly body: RecordedRequest["body"];
  readonly warnings: readonly ResolvedWarning[];
  /** The model facts the connection resolved, where the row states its ranges and spellings. */
  readonly generation: GenerationCapability | undefined;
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
    connection: transcriptConnection(connection),
    params,
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [{ role: "user", content: [{ type: "text", text: "Hello." }] }],
  });
  const [first] = recorded;
  if (first === undefined) {
    throw new Error("the turn reached no endpoint");
  }
  return {
    body: first.body,
    warnings: warningsOf(turn.events),
    generation: connection.capability.kind === "generation" ? connection.capability.generation : undefined,
  };
}

const OLLAMA_MODEL = "spelling-model";
const OLLAMA_URL = "http://127.0.0.1:11434/v1";
const OLLAMA_DONE = JSON.stringify({ model: OLLAMA_MODEL, message: { role: "assistant", content: "ok" }, done: true, ["done_reason"]: "stop" });

/** One chat turn on an Ollama connection, whose turn goes out on the native `/api/chat` route with its samplers in
 *  `options`; the options the server received and the turn's warnings. */
async function sendToOllama(
  params: UserIntent,
  declared?: DeclaredCapability,
): Promise<{ readonly options: unknown; readonly warnings: readonly ResolvedWarning[] }> {
  const recorded: RecordedRequest[] = [];
  await using root = await createRuntimeRoot({
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (new URL(request.url).pathname !== "/api/chat") {
        return Response.json({ data: [{ id: OLLAMA_MODEL }] });
      }
      recorded.push(await recordRequest(request));
      return new Response(OLLAMA_DONE, { headers: { "content-type": "application/x-ndjson" } });
    },
  });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: OLLAMA,
    model: OLLAMA_MODEL,
    baseUrl: OLLAMA_URL,
    ...(declared === undefined ? { declaredFeatures: {} } : { declared }),
  });
  const turn = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params,
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [{ role: "user", content: [{ type: "text", text: "Hello." }] }],
  });
  const [first] = recorded;
  if (first === undefined) {
    throw new Error("the turn reached no endpoint");
  }
  return { options: first.body["options"], warnings: warningsOf(turn.events) };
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

/** The turn's sampler warnings: a drop or a clamp, apart from what the route says of caching or the prompt. */
function samplerWarnings(warnings: readonly ResolvedWarning[]): readonly ResolvedWarning[] {
  return warnings.filter((warning) => warning.code === WARNING_CODE.samplingKnobDropped || warning.code === WARNING_CODE.samplingKnobClamped);
}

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
  // llama.cpp's defaults are its launch flags', so its row states each off and the off rides there.
  expect((await send(LLAMA_CPP, { minP: 0 })).body["min_p"]).toBe(0);
});

test("an off the server states no spelling for is left out and named in a drop warning, so the user learns it did not reach the server", async () => {
  // NanoGPT takes top-k from 1, and its row says nothing of an off: 0 would sit below the range it states, and what its
  // own default runs is not known to be off.
  const nano = await send(NANOGPT, { topK: 0 });
  expect(nano.body).not.toHaveProperty("top_k");
  expect(samplerWarnings(nano.warnings)).toMatchObject([{ code: WARNING_CODE.samplingKnobDropped, knob: "topK" }]);
  // Control: a value that is not off and past the range still rides at its end, and says so.
  const past = await send(NANOGPT, { topK: 500 });
  expect(past.body["top_k"]).toBe(200);
  expect(samplerWarnings(past.warnings)).toMatchObject([{ code: WARNING_CODE.samplingKnobClamped, knob: "topK", value: 200 }]);
});

test("an off the server runs by default is left out, where its stated default is that off", async () => {
  const declaring = (samplingDefaults: { readonly topK: number }): DeclaredCapability =>
    declaredCapabilitySchema.parse({
      kind: "generation",
      server: { detectServer: false },
      generation: { sampling: { topK: { min: 0, max: 200 } }, samplingDefaults, samplerSpellings: { topK: { off: 0 } } },
    });
  expect((await send(CUSTOM, { topK: 0 }, declaring({ topK: 0 }))).body).not.toHaveProperty("top_k");
  // Control: a server that runs top-k at 40 unless told is sent the off.
  expect((await send(CUSTOM, { topK: 0 }, declaring({ topK: 40 }))).body["top_k"]).toBe(0);
});

test("a whole-context penalty window reaches each server in its own spelling, and a server with none drops it by name", async () => {
  const params = { repetitionPenaltyRange: WHOLE_CONTEXT_WINDOW, dryPenaltyLastN: WHOLE_CONTEXT_WINDOW } satisfies UserIntent;
  const kobold = await send(KOBOLDCPP, params);
  // KoboldCpp clamps the repetition window to the context, so its largest count is the whole context, and it reads a DRY
  // window of 0 as the whole context.
  const wholeWindow = kobold.generation?.samplerSpellings?.repetitionPenaltyRange?.special?.wholeContext;
  expect(wholeWindow).toBeGreaterThan(0);
  expect(kobold.body["rep_pen_range"]).toBe(wholeWindow);
  expect(kobold.body["dry_penalty_last_n"]).toBe(0);
  expect(droppedKnobs(kobold.warnings)).toEqual([]);

  // llama.cpp refuses -1 on both windows and has no other spelling.
  const llama = await send(LLAMA_CPP, params);
  expect(llama.body).not.toHaveProperty("repeat_last_n");
  expect(llama.body).not.toHaveProperty("dry_penalty_last_n");
  expect(droppedKnobs(llama.warnings)).toEqual(["repetitionPenaltyRange", "dryPenaltyLastN"]);

  // KoboldCpp has no off for its DRY window, because 0 is the whole context there: the off is left out, and the turn
  // names it, since the window its own default runs is not known to be off.
  const koboldOff = await send(KOBOLDCPP, { dryPenaltyLastN: 0 });
  expect(koboldOff.body).not.toHaveProperty("dry_penalty_last_n");
  expect(droppedKnobs(koboldOff.warnings)).toEqual(["dryPenaltyLastN"]);

  // A server that states a window's range but no whole-context spelling never gets -1 below its minimum.
  const unstated = declaredCapabilitySchema.parse({
    kind: "generation",
    server: { detectServer: false },
    generation: { sampling: { repetitionPenaltyRange: { min: 0, max: 4096 } } },
  });
  const custom = await send(CUSTOM, { repetitionPenaltyRange: WHOLE_CONTEXT_WINDOW }, unstated);
  expect(custom.body).not.toHaveProperty("repeat_last_n");
  expect(droppedKnobs(custom.warnings)).toEqual(["repetitionPenaltyRange"]);
});

test("a value past the server's hard range rides at its end, and the turn says which knob and what rode", async () => {
  const clamped = await send(LLAMA_CPP, { temperature: 7 });
  const ceiling = clamped.generation?.sampling.temperature?.max;
  expect(ceiling).toBeLessThan(7);
  expect(clamped.body["temperature"]).toBe(ceiling);
  expect(clamped.warnings.filter((warning) => warning.code === WARNING_CODE.samplingKnobClamped)).toMatchObject([{ knob: "temperature", value: ceiling }]);

  // Control: a value inside the range rides unchanged and raises no clamp.
  const inside = await send(LLAMA_CPP, { temperature: 1.2 });
  expect(inside.body["temperature"]).toBe(1.2);
  expect(inside.warnings.filter((warning) => warning.code === WARNING_CODE.samplingKnobClamped)).toEqual([]);
});

test("an Ollama turn sends each off and a whole-context window in Ollama's own spelling, where its defaults run top-k 40 and top-p 0.9", async () => {
  const sent = await sendToOllama({
    topK: 0,
    topP: 1,
    minP: 0,
    repetitionPenalty: 1,
    frequencyPenalty: 0,
    presencePenalty: 0,
    repetitionPenaltyRange: WHOLE_CONTEXT_WINDOW,
  });
  expect(sent.options).toMatchObject({
    ["top_k"]: 0,
    ["top_p"]: 1,
    ["min_p"]: 0,
    ["repeat_penalty"]: 1,
    ["frequency_penalty"]: 0,
    ["presence_penalty"]: 0,
    ["repeat_last_n"]: -1,
  });
  expect(samplerWarnings(sent.warnings)).toEqual([]);
  // Control: a value on the scale rides as the preset states it.
  expect((await sendToOllama({ topK: 40 })).options).toMatchObject({ ["top_k"]: 40 });
});

test("an LM Studio turn sends each off in LM Studio's own spelling, whatever the loaded model's preset runs", async () => {
  const sent = await send(LM_STUDIO, { topK: 0, topP: 1, repetitionPenalty: 1, frequencyPenalty: 0, presencePenalty: 0 });
  expect(sent.body).toMatchObject({ ["top_k"]: 0, ["top_p"]: 1, ["repeat_penalty"]: 1, ["frequency_penalty"]: 0, ["presence_penalty"]: 0 });
  expect(samplerWarnings(sent.warnings)).toEqual([]);
  // Control: a value on the scale rides as the preset states it.
  expect((await send(LM_STUDIO, { topK: 40 })).body["top_k"]).toBe(40);
});

const IMPORTED_PRESET = {
  topK: 0,
  topP: 1,
  minP: 0,
  repetitionPenalty: 1,
  frequencyPenalty: 0,
  presencePenalty: 0,
  typicalP: 1,
  topA: 0,
  repetitionPenaltyRange: 0,
} satisfies UserIntent;

/** A hosted router's model that lists the parameters it takes, as a real NanoGPT model does: the OpenAI standard's. */
const LISTED_STANDARD_SET = declaredCapabilitySchema.parse({
  kind: "generation",
  server: { detectServer: false },
  generation: {
    sampling: { temperature: { min: 0, max: 2 }, topP: { min: 0, max: 1 }, frequencyPenalty: { min: -2, max: 2 }, presencePenalty: { min: -2, max: 2 } },
  },
});

/** The knobs a turn's sampler warnings name that the connection's model does take: the drops that tell the user an off
 *  did not reach a knob the server runs. */
function warnedKnobsTaken(sent: Sent): readonly (string | undefined)[] {
  const taken = Object.keys(sent.generation?.sampling ?? {});
  return droppedKnobs(sent.warnings).filter((knob) => knob !== undefined && taken.includes(knob));
}

test("an imported preset's offs raise no drop warning for a knob the server runs off by its protocol or does not take", async () => {
  const custom = await send(CUSTOM, IMPORTED_PRESET);
  // Control: Custom takes the standard's three and none of the other six, so the silence covers both an off the protocol
  // already runs and an off for a knob the server never applies.
  expect(Object.keys(custom.generation?.sampling ?? {})).toEqual(expect.arrayContaining(["topP", "frequencyPenalty", "presencePenalty"]));
  expect(Object.keys(custom.generation?.sampling ?? {})).not.toContain("topK");
  expect(droppedKnobs(custom.warnings)).toEqual([]);

  const router = await send(NANOGPT, IMPORTED_PRESET, LISTED_STANDARD_SET);
  expect(Object.keys(router.generation?.sampling ?? {})).toEqual(expect.arrayContaining(["topP", "frequencyPenalty", "presencePenalty"]));
  expect(droppedKnobs(router.warnings)).toEqual([]);
});

test("a value that is not an off still names a knob the server does not take", async () => {
  const sent = await send(CUSTOM, { topK: 40, minP: 0, repetitionPenaltyRange: WHOLE_CONTEXT_WINDOW });
  // The off for min-p stays silent beside them.
  expect(droppedKnobs(sent.warnings)).toEqual(["topK", "repetitionPenaltyRange"]);
});

test("an off for a knob the server takes and runs on by default is named, whether the default is stated or unknown", async () => {
  const taking = (generation: object): DeclaredCapability =>
    declaredCapabilitySchema.parse({
      kind: "generation",
      server: { detectServer: false },
      generation: { sampling: { topK: { min: 0, max: 200 } }, ...generation },
    });
  // No spelling for off and a stated default of 0: the server runs top-k off already, so the off is left out silently.
  const off = await send(CUSTOM, { topK: 0 }, taking({ samplingDefaults: { topK: 0 } }));
  expect(off.body).not.toHaveProperty("top_k");
  expect(warnedKnobsTaken(off)).toEqual([]);
  // Control: the same server stating a default of 40 runs top-k on, and the user's off is named.
  const on = await send(CUSTOM, { topK: 0 }, taking({ samplingDefaults: { topK: 40 } }));
  expect(on.body).not.toHaveProperty("top_k");
  expect(warnedKnobsTaken(on)).toEqual(["topK"]);
  // And a default nobody states is not known to be off.
  expect(warnedKnobsTaken(await send(CUSTOM, { topK: 0 }, taking({})))).toEqual(["topK"]);
});

test("an Ollama connection whose top-k states no off and runs on by default is named when the preset turns it off", async () => {
  const stated = declaredCapabilitySchema.parse({
    kind: "generation",
    server: { detectServer: false },
    generation: { samplingDefaults: { topK: 40 }, samplerSpellings: { topK: {} } },
  });
  const sent = await sendToOllama({ topK: 0, topP: 1 }, stated);
  expect(sent.options).not.toHaveProperty("top_k");
  expect(droppedKnobs(sent.warnings)).toEqual(["topK"]);
});

test("a KoboldCpp connection that states its own defaults is sent each off by that statement, not by the stock flags", async () => {
  // Launched with `--gendefaults`, the server runs min-p at 0.05 and top-a at 0.2 unless the body says otherwise.
  const gendefaults = declaredCapabilitySchema.parse({
    kind: "generation",
    server: { detectServer: false },
    generation: { samplingDefaults: { minP: 0.05, topA: 0.2 } },
  });
  const stated = await send(KOBOLDCPP, { minP: 0, topA: 0, typicalP: 1 }, gendefaults);
  expect(stated.body["min_p"]).toBe(0);
  expect(stated.body["top_a"]).toBe(0);
  // Control: a knob the connection states no default for stays on the stock flag, so its off is left out.
  expect(stated.body).not.toHaveProperty("typical_p");
  expect(samplerWarnings(stated.warnings)).toEqual([]);
});
