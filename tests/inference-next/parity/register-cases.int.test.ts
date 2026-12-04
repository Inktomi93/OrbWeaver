// @subject tests/inference-next/parity/register.ts
// The register's executable half: the one entry with a `still-differs` old package that a request can actually observe.
// 4688's tool carries `inputExamples` into the V4 call and every non-Anthropic wire drops them with no warning, so the
// case drives the same tool down two wires: Anthropic forwards them (the control that the fixture put them on the
// tool), and the compatible wire does not. The expected value in the register is that BOTH carry them.
import type { WireTool } from "@orb/inference-next";
import { expect, test } from "@orb/testkit/node";
import { chatCapability, driveChat } from "../../inference/conformance/runtime.fixtures.ts";

const EXAMPLE = "lantern-under-the-stairs";

const TOOL: WireTool = {
  name: "lookup",
  description: "Look one thing up.",
  parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
  inputExamples: [{ query: EXAMPLE }],
};

const SCRIPT = { deltas: ["done"], stop: "stop", tokensIn: 9, tokensOut: 2 } as const;

/** Every string anywhere in a captured body, so "the examples are not in it" cannot be fooled by where they land. */
function stringsOf(value: unknown): readonly string[] {
  if (typeof value === "string") {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.flatMap(stringsOf);
  }
  if (typeof value === "object" && value !== null) {
    return Object.values(value).flatMap(stringsOf);
  }
  return [];
}

test("4688: a tool's input examples ride an Anthropic turn and are dropped, silently, on the compatible wire", async () => {
  const capability = chatCapability({ tools: { parallel: false } });
  const native = await driveChat("anthropic-messages", { script: SCRIPT, capability, tools: [TOOL] });
  const compatible = await driveChat({ wire: "openai-compat", api: "chat-completions" }, { script: SCRIPT, capability, tools: [TOOL] });

  // The control: the fixture really did put the examples on the tool, and a wire with a native channel forwards them.
  expect(native.captured.length).toBeGreaterThan(0);
  expect(JSON.stringify(native.captured[0])).toContain(EXAMPLE);
  // The register's expected value says this wire carries them too. It does not: the tool goes out clean and no warning
  // names the loss, which is the "asked for and lost" shape the plan exists to delete.
  expect(compatible.captured.length).toBeGreaterThan(0);
  expect(stringsOf(compatible.captured[0])).not.toContain(EXAMPLE);
  // And the drop is silence: the turn has no result-level warnings channel, so the witness is that nothing on the turn's
  // event stream names what was lost. A warning added later would land here and fail this line, which is the point.
  expect(compatible.turn.events.filter((event) => stringsOf(event).includes(EXAMPLE))).toEqual([]);
});
