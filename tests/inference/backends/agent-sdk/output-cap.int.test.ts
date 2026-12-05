// @subject packages/inference/src/funnel/resolve-chat.ts
// @subject packages/contracts/src/inference/capability/reads.ts
// The bundled Claude runtime caps a reply at its own default when it is told no cap, so a preset that states none must
// still send the model's declared ceiling, as the direct Anthropic wire does. The request is read off the wire capture
// (the SDK query input the spawn env is built from), through the real root and the scripted runtime.
import { expect, test } from "@orb/testkit/node";
import { chatCapability, driveChat } from "../../conformance/runtime.fixtures.ts";

const ROUTE = { wire: "agent-sdk", api: "agent-sdk" } as const;
const CEILING = 4096;
const PRESET_CAP = 1000;
const SCRIPT = { deltas: ["ok"], stop: "stop", tokensIn: 5, tokensOut: 1 } as const;
const CAPABILITY = chatCapability({ output: { maxTokens: { min: 1, max: CEILING }, structured: ["schema"], modalities: ["text"] } });

async function sentCap(params: Parameters<typeof driveChat>[1]["params"]): Promise<unknown> {
  const { captured } = await driveChat(ROUTE, { script: SCRIPT, capability: CAPABILITY, params });
  return captured[0]?.["maxTokens"];
}

test("a preset that states no output cap sends the declared ceiling", async () => {
  expect(await sentCap({})).toBe(CEILING);
});

test("a preset that states an output cap sends its own", async () => {
  expect(await sentCap({ maxOutputTokens: PRESET_CAP })).toBe(PRESET_CAP);
});
