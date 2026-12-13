// @subject packages/inference/src/plan/compose.ts
// @subject packages/inference/src/plan/tools.ts
// A structured payload that rides a tool asks the model for one call, on every OpenAI-shaped body whose route carries the
// switch: the reply reads the first call named for the format, so a second one would be lost. A server stated not to read
// the field is sent nothing, exactly as a user's own one-call ask would be.
import type { GenerationCapability } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, OPENAI_PROVIDER_ID, OPENROUTER_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoute } from "./runtime.fixtures.ts";
import { CONFORMANCE_RESPONSE_FORMAT, chatCapability, driveChat, MAX_OUTPUT_TOKENS } from "./runtime.fixtures.ts";

// The wire field that asks for one tool call at a time, spelled as the server reads it.
const PARALLEL_TOOL_CALLS_KEY = "parallel_tool_calls";

const SCRIPT = { deltas: ["done"], stop: "stop", tokensIn: 9, tokensOut: 2 } as const;

/** The four OpenAI-shaped bodies: the compatible package, the OpenAI package's chat route, Responses and the router. */
const BODIES: readonly { readonly body: string; readonly route: ChatRoute; readonly providerId: string }[] = [
  { body: "compatible", route: { wire: WIRE.openaiCompat, api: "chat-completions" }, providerId: CUSTOM_OPENAI_PROVIDER_ID },
  { body: "OpenAI-native chat", route: { wire: WIRE.openaiCompat, api: "chat-completions" }, providerId: OPENAI_PROVIDER_ID },
  { body: "Responses", route: { wire: WIRE.openaiCompat, api: "responses" }, providerId: OPENAI_PROVIDER_ID },
  { body: "OpenRouter", route: { wire: WIRE.openaiCompat, api: "chat-completions" }, providerId: OPENROUTER_PROVIDER_ID },
];

// No native schema carrier, so the payload rides a tool.
const TOOL_VEHICLE_OUTPUT: GenerationCapability["output"] = { maxTokens: { min: 1, max: MAX_OUTPUT_TOKENS }, modalities: ["text"] };

/** Whether a captured body offers the format's tool, whichever field the wire spells tools in. */
const offersFormatTool = (body: unknown): boolean => JSON.stringify(body).includes(`"${CONFORMANCE_RESPONSE_FORMAT.name}"`);

test.each(BODIES)(
  "a structured tool turn on the $body body asks for one call, and a server that reads no switch is sent none",
  async ({ route, providerId }) => {
    const honoured = await driveChat(route, {
      script: SCRIPT,
      providerId,
      capability: chatCapability({ output: TOOL_VEHICLE_OUTPUT, tools: { parallel: true } }),
      responseFormat: CONFORMANCE_RESPONSE_FORMAT,
    });
    expect(honoured.captured.length).toBeGreaterThan(0);
    expect(offersFormatTool(honoured.captured[0])).toBe(true);
    expect(honoured.captured[0]).toMatchObject({ [PARALLEL_TOOL_CALLS_KEY]: false });

    const unread = await driveChat(route, {
      script: SCRIPT,
      providerId,
      capability: chatCapability({ output: TOOL_VEHICLE_OUTPUT, tools: { parallel: true, parallelControl: false } }),
      responseFormat: CONFORMANCE_RESPONSE_FORMAT,
    });
    // Control: the payload still rides its tool, so the absence below is the gate and not a turn that carried nothing.
    expect(offersFormatTool(unread.captured[0])).toBe(true);
    expect(JSON.stringify(unread.captured[0])).not.toContain(PARALLEL_TOOL_CALLS_KEY);
  },
);

/** Routes whose own row states no parallel switch: the model's server never reads the field, whatever its catalog says, so a
 *  turn on a cold catalog (nothing answered yet) is sent none either. */
const ROUTES_WITHOUT_THE_SWITCH: readonly { readonly body: string; readonly route: ChatRoute; readonly providerId: string }[] = [
  { body: "DeepSeek chat", route: { wire: WIRE.openaiCompat, api: "chat-completions" }, providerId: "deepseek" },
  { body: "Ollama Responses", route: { wire: WIRE.openaiCompat, api: "responses" }, providerId: "ollama" },
];

test.each(ROUTES_WITHOUT_THE_SWITCH)(
  "a structured tool turn on the $body route is sent no parallel switch on a cold catalog",
  async ({ route, providerId }) => {
    const cold = await driveChat(route, {
      script: SCRIPT,
      providerId,
      capability: chatCapability({ output: TOOL_VEHICLE_OUTPUT, tools: { parallel: true } }),
      responseFormat: CONFORMANCE_RESPONSE_FORMAT,
    });
    // Control: the payload still rides its tool, so the absence below is the gate and not a turn that carried nothing.
    expect(offersFormatTool(cold.captured[0])).toBe(true);
    expect(JSON.stringify(cold.captured[0])).not.toContain(PARALLEL_TOOL_CALLS_KEY);
  },
);
