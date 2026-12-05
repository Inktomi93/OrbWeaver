// @subject packages/inference/src/plan/tools.ts
// @subject packages/inference/src/plan/sampling.ts
// What a turn states and a wire has no field for is carried another way or named in a warning, never lost in silence:
// a tool's input examples on the compatible routes (the AI SDK's `addToolInputExamplesMiddleware` exists because those
// wires have no examples channel), and a sampler the Messages and Google wires have no field for.
import type { WireTool } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { chatCapability, driveChat } from "./runtime.fixtures.ts";

const EXAMPLE = "lantern-under-the-stairs";

const TOOL: WireTool = {
  name: "lookup",
  description: "Look one thing up.",
  parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
  inputExamples: [{ query: EXAMPLE }],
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

function namesMinP(events: readonly { readonly kind: string }[]): boolean {
  return events.some((event) => event.kind === "warning" && "message" in event && typeof event.message === "string" && event.message.includes("minP"));
}

test.each(SAMPLER_WIRES)("a stated min-p on the %s wire is named in a drop warning", async (wire) => {
  const capability = chatCapability({ sampling: { temperature: { min: 0, max: 1 }, minP: { min: 0, max: 1 } } });
  const turn = await driveChat(wire, { script: SCRIPT, capability, params: { ...UNCARRIED_SAMPLER, temperature: 0.5, effort: "none" } });
  expect(turn.captured.length).toBeGreaterThan(0);
  // The control: the stated temperature reaches the body, so the sampling did resolve.
  expect(JSON.stringify(turn.captured[0])).toContain("0.5");
  expect(JSON.stringify(turn.captured[0])).not.toContain("0.05");
  expect(namesMinP(turn.turn.events)).toBe(true);
});
