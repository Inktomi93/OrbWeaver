// @subject packages/inference-next/src/roles/chat-request.ts
// A turn's posture rides the projection onto every arm, so the knob resolver sizes a side generation as one: a
// reasoning side generation's output cap grows to hold the reasoning beside the stated answer, where a chat turn sends
// the stated cap as-is. Each case projects one `ChatTurnInput` through `toChatRequest` and reads the cap the route sent.
import type { ChatApi, Wire } from "@orb/contracts/inference";
import type { ChatTurnInput } from "@orb/inference-next";
import { toChatRequest } from "@orb/inference-next";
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
  { wire: "openai-compat", api: "chat-completions", providerId: "custom-openai", capKey: "max_tokens" },
  { wire: "agent-sdk", api: "agent-sdk", providerId: "claude-sub", capKey: "maxTokens" },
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
  const [body] = route.wire === "agent-sdk" ? turn.captured : turn.sent.map((request) => request.body);
  return body?.[route.capKey];
}

for (const route of ROUTES) {
  test(`${route.wire}/${route.api}: a side generation's cap grows to hold its reasoning, and a chat turn sends the stated cap`, async () => {
    expect(await sentCap(route, "chat")).toBe(STATED_CAP);
    const sideGen = await sentCap(route, "side-gen");
    expect(typeof sideGen === "number" && sideGen > STATED_CAP, `side-gen cap ${String(sideGen)}`).toBe(true);
  });
}
