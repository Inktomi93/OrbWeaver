// @subject packages/inference/src/roles/chat-request.ts
// A turn's posture rides the projection onto every arm, so the knob resolver sizes a side generation as one: a
// reasoning side generation's output cap grows to hold the reasoning beside the stated answer, where a chat turn sends
// the stated cap as-is. Each case projects one `ChatTurnInput` through `toChatRequest` and reads the cap the route sent.
import type { ChatApi, Wire } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import type { ChatTurnInput } from "@orb/inference";
import { toChatRequest } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { chatCapability, driveRouteTurn, modelForWire } from "../conformance/runtime.fixtures.ts";
import { wireConnection } from "./runtime.fixtures.ts";

const STATED_CAP = 1000;

type ChatPosture = NonNullable<ChatTurnInput["posture"]>;

/** One route the projection serves, the row it runs on, and where its sent output cap is read. */
interface PostureRoute {
  readonly wire: Wire;
  readonly api: ChatApi;
  readonly providerId: string;
  readonly capKey: string;
}

const ROUTES: readonly PostureRoute[] = [
  { wire: WIRE.openaiCompat, api: "chat-completions", providerId: CUSTOM_OPENAI_PROVIDER_ID, capKey: "max_tokens" },
  { wire: WIRE.agentSdk, api: "agent-sdk", providerId: "claude-sub", capKey: "maxTokens" },
];

async function sentCap(route: PostureRoute, posture: ChatPosture): Promise<unknown> {
  const turn = await driveRouteTurn({ wire: route.wire, api: route.api }, { deltas: ["ok"], stop: "stop", tokensIn: 5, tokensOut: 1 }, async (root, chatId) =>
    toChatRequest({
      connection: await wireConnection(root, {
        task: "chat",
        providerId: route.providerId,
        model: modelForWire(route.wire),
        api: route.api,
        capability: chatCapability(),
      }),
      params: { effort: "high", maxOutputTokens: STATED_CAP },
      posture,
      systemPrompt: { static: "You are a fixture.", dynamic: "" },
      history: [{ role: "user", content: [{ type: "text", text: "Hello." }] }],
      chatId,
      signal: new AbortController().signal,
    }),
  );
  const [body] = route.wire === WIRE.agentSdk ? turn.captured : turn.sent.map((request) => request.body);
  return body?.[route.capKey];
}

for (const route of ROUTES) {
  test(`${route.wire}/${route.api}: a side generation's cap grows to hold its reasoning, and a chat turn sends the stated cap`, async () => {
    expect(await sentCap(route, "chat")).toBe(STATED_CAP);
    // The stated cap of 1000 grows to the 8192 the conformance model can answer with, beside its high effort.
    expect(await sentCap(route, "side-gen")).toBe(8192);
  });
}
