// @subject packages/inference/src/plan/tools.ts
// @subject packages/inference/src/plan/sampling.ts
// What a turn states and a wire has no field for is carried another way or named in a warning, never lost in silence:
// a tool's input examples on the compatible routes (the AI SDK's `addToolInputExamplesMiddleware` exists because those
// wires have no examples channel), a sampler the Messages and Google wires have no field for, an offered tool set a
// route cannot carry, the one-call-at-a-time switch on each route, and a continuation a route cannot make.

import type { Capability, DeclaredCapability } from "@orb/contracts/inference";
import { declaredCapabilitySchema, WARNING_CODE, WIRE } from "@orb/contracts/inference";
import type { ChatHistoryMessage, ChatTool } from "@orb/inference";
import { toolInputOf } from "@orb/kit/json-schema";
import { nonEmpty, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { chatCapability, driveChat } from "./runtime.fixtures.ts";

const EXAMPLE = "lantern-under-the-stairs";

const TOOL: ChatTool = {
  type: "function",
  name: "lookup",
  description: "Look one thing up.",
  inputSchema: present(toolInputOf({ type: "object", properties: { query: { type: "string" } }, required: ["query"] })),
  inputExamples: [{ input: { query: EXAMPLE } }],
};

const SCRIPT = { deltas: ["done"], stop: "stop", tokensIn: 9, tokensOut: 2 } as const;

/** Where a captured body carries the example, whatever field the wire put it in. */
const carries = (body: unknown): boolean => JSON.stringify(body).includes(EXAMPLE);

/** What became of the examples on one turn: on the wire, named in a warning, or nowhere. */
function outcomeOf(onWire: boolean, warned: boolean): "carried" | "warned" | "silent" {
  if (onWire) {
    return "carried";
  }
  return warned ? "warned" : "silent";
}

const COMPATIBLE_ROUTES = [
  { wire: "openai-compat", api: "chat-completions" },
  { wire: "openai-compat", api: "responses" },
] as const;

test.each(COMPATIBLE_ROUTES)("the $api route carries a tool's input examples or warns by tool name", async (route) => {
  const capability = chatCapability({ tools: { parallel: false } });
  const native = await driveChat("anthropic-messages", { script: SCRIPT, capability, tools: [TOOL] });
  const compatible = await driveChat(route, { script: SCRIPT, capability, tools: [TOOL] });

  // The control: the fixture really put the examples on the tool, and a wire with a native channel forwards them.
  expect(native.captured.length).toBeGreaterThan(0);
  expect(carries(native.captured[0])).toBe(true);
  expect(compatible.captured.length).toBeGreaterThan(0);
  const warnedByName = compatible.turn.events.some((event) => event.kind === "warning" && event.message.includes(TOOL.name));
  expect(["carried", "warned"]).toContain(outcomeOf(carries(compatible.captured[0]), warnedByName));
});

// Thinking off, because a thinking Claude turn withholds the temperature the cases use as their control.
const UNCARRIED_SAMPLER = { minP: 0.05 } as const;
const SAMPLER_WIRES = ["anthropic-messages", "google-generative-ai"] as const;

/** Every number a captured body holds, at any depth, and the values it states under `key`. */
function numbersIn(body: unknown, key?: string): number[] {
  if (typeof body === "number") {
    return key === undefined ? [body] : [];
  }
  if (typeof body !== "object" || body === null) {
    return [];
  }
  return Object.entries(body).flatMap(([name, value]) => (key === undefined || name === key ? numbersIn(value) : numbersIn(value, key)));
}

test.each(SAMPLER_WIRES)("a stated min-p on the %s wire is named in a drop warning", async (wire) => {
  const capability = chatCapability({ sampling: { temperature: { min: 0, max: 1 }, minP: { min: 0, max: 1 } } });
  const turn = await driveChat(wire, { script: SCRIPT, capability, params: { ...UNCARRIED_SAMPLER, temperature: 0.5, effort: "none" } });
  expect(turn.captured.length).toBeGreaterThan(0);
  // The control: the stated temperature reaches the body, so the sampling did resolve, and the min-p value rides nowhere.
  expect(numbersIn(turn.captured[0], "temperature")).toEqual([0.5]);
  expect(numbersIn(turn.captured[0])).not.toContain(UNCARRIED_SAMPLER.minP);
  expect(turn.turn.events).toContainEqual(expect.objectContaining({ kind: "warning", code: WARNING_CODE.samplingKnobDropped, knob: "minP" }));
});

// An offered tool set on a route whose model carries no tools goes without the tools and names the withdrawal, on every
// wire. The forced half (a forced choice, or terminal declarations, refused) is in `tests/inference/plan/tools.int.test.ts`.
const TOOLLESS_WIRES = [
  { wire: "openai-compat", api: "chat-completions" },
  { wire: "anthropic-messages", api: "anthropic-messages" },
  { wire: "google-generative-ai", api: "google-generative-ai" },
] as const;

/** Whether a captured body offers the tool at all, whichever field the wire spells tools in. */
const offersTool = (body: unknown): boolean => JSON.stringify(body).includes(`"${TOOL.name}"`);

/** The same capability with the tools block cleared: only `null` removes what a curated row states for the model. */
function withoutTools(capability: Capability): DeclaredCapability {
  if (capability.kind !== "generation") {
    throw new Error(`a ${capability.kind} capability has no tools block`);
  }
  return declaredCapabilitySchema.parse({ ...capability, generation: { ...capability.generation, tools: null }, server: { detectServer: false } });
}

test.each(TOOLLESS_WIRES)("an offered tool set a route cannot carry goes without the tools and names it on the $wire wire", async (route) => {
  const carrying = chatCapability({ tools: { parallel: false } });
  const control = await driveChat(route, { script: SCRIPT, capability: carrying, tools: [TOOL] });
  expect(offersTool(control.captured[0])).toBe(true);
  expect(control.turn.events).not.toContainEqual(expect.objectContaining({ kind: "warning", code: WARNING_CODE.sdkUnsupportedTool }));
  const turn = await driveChat(route, { script: SCRIPT, declared: withoutTools(carrying), tools: [TOOL] });
  expect(turn.captured.length).toBeGreaterThan(0);
  expect(offersTool(turn.captured[0])).toBe(false);
  expect(turn.turn.events).toContainEqual(expect.objectContaining({ kind: "warning", code: WARNING_CODE.sdkUnsupportedTool }));
});

// A preset's one-call-at-a-time switch on a turn with tools.
const ONE_AT_A_TIME = { advanced: { parallelToolCalls: false } } as const;
const RESPONSES = { wire: "openai-compat", api: "responses" } as const;
const GOOGLE = { wire: "google-generative-ai", api: "google-generative-ai" } as const;

test("a Responses turn with tools carries `parallel_tool_calls: false`, and a server that does not read it is told so", async () => {
  const turn = await driveChat(RESPONSES, { script: SCRIPT, capability: chatCapability({ tools: { parallel: true } }), tools: [TOOL], params: ONE_AT_A_TIME });
  expect(offersTool(turn.captured[0])).toBe(true);
  expect(turn.captured[0]).toMatchObject({ ["parallel_tool_calls"]: false });
  // Control: a stored `true` is the endpoint's own default and rides nothing.
  const stored = await driveChat(RESPONSES, {
    script: SCRIPT,
    capability: chatCapability({ tools: { parallel: true } }),
    tools: [TOOL],
    params: { advanced: { parallelToolCalls: true } },
  });
  expect(JSON.stringify(stored.captured[0])).not.toContain("parallel_tool_calls");
  const unread = await driveChat(RESPONSES, {
    script: SCRIPT,
    capability: chatCapability({ tools: { parallel: true, parallelControl: false } }),
    tools: [TOOL],
    params: ONE_AT_A_TIME,
  });
  expect(JSON.stringify(unread.captured[0])).not.toContain("parallel_tool_calls");
  expect(unread.turn.events).toContainEqual(expect.objectContaining({ kind: "warning", code: WARNING_CODE.samplingKnobDropped, knob: "parallelToolCalls" }));
});

test("the chat-completions route sends the one-call-at-a-time switch, and the Messages route spells it its own way", async () => {
  const compat = await driveChat(
    { wire: WIRE.openaiCompat, api: "chat-completions" },
    { script: SCRIPT, capability: chatCapability({ tools: { parallel: true } }), tools: [TOOL], params: ONE_AT_A_TIME },
  );
  expect(compat.captured[0]).toMatchObject({ ["parallel_tool_calls"]: false });
  const anthropic = await driveChat("anthropic-messages", {
    script: SCRIPT,
    capability: chatCapability({ tools: { parallel: true } }),
    tools: [TOOL],
    params: ONE_AT_A_TIME,
  });
  expect(JSON.stringify(anthropic.captured[0])).toContain("disable_parallel_tool_use");
});

// Gemini cannot serialize function calls, so the switch is named as dropped, and only on a turn whose tools ride.
test("a Google turn whose tools ride names parallelToolCalls in sampling_knob_dropped, and one with no tools says nothing", async () => {
  const capability = chatCapability({ tools: { parallel: true } });
  const withTools = await driveChat(GOOGLE, { script: SCRIPT, capability, params: ONE_AT_A_TIME, tools: [TOOL] });
  expect(withTools.turn.events).toContainEqual(expect.objectContaining({ kind: "warning", code: WARNING_CODE.samplingKnobDropped, knob: "parallelToolCalls" }));
  expect(nonEmpty(withTools.turn.events).filter((event) => event.kind === "warning" && event.code === WARNING_CODE.sdkUnsupportedTool)).toEqual([]);
  // Control: no tools ride, so there is no call to serialize and nothing is said; a stored `true` is the default and says nothing either.
  const bare = await driveChat(GOOGLE, { script: SCRIPT, capability, params: ONE_AT_A_TIME });
  expect(bare.turn.events).not.toContainEqual(expect.objectContaining({ kind: "warning", knob: "parallelToolCalls" }));
  const stored = await driveChat(GOOGLE, { script: SCRIPT, capability, params: { advanced: { parallelToolCalls: true } }, tools: [TOOL] });
  expect(stored.turn.events).not.toContainEqual(expect.objectContaining({ kind: "warning", knob: "parallelToolCalls" }));
});

// A turn that ends on an assistant row, on a route that cannot continue it, names the lost continuation.
const CONTINUED_HISTORY = [
  { role: "user", content: [{ type: "text", text: "Say something." }] },
  { role: "assistant", content: [{ type: "text", text: "The answer is" }] },
] as const satisfies readonly ChatHistoryMessage[];

test("a trailing assistant row on the Responses route is sent plain and the turn says the continuation was lost", async () => {
  const turn = await driveChat(RESPONSES, { script: SCRIPT, capability: chatCapability({}), history: CONTINUED_HISTORY });
  expect(JSON.stringify(turn.captured[0])).toContain("The answer is");
  expect(turn.turn.events).toContainEqual(expect.objectContaining({ kind: "warning", code: WARNING_CODE.prefillContinuationLost }));
  // Control: a turn that ends on the user's row has no continuation to lose.
  const closed = await driveChat(RESPONSES, { script: SCRIPT, capability: chatCapability({}) });
  expect(closed.turn.events).not.toContainEqual(expect.objectContaining({ kind: "warning", code: WARNING_CODE.prefillContinuationLost }));
});
