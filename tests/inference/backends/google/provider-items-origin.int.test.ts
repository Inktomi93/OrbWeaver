// A stored call and result of a tool a provider ran go back only to a route of the same origin. Another vendor's
// converter rebuilds a foreign item into a request that vendor refuses: Anthropic's web search on Gemini becomes an
// unanswered `functionCall`. So a Gemini route drops an Anthropic item by name and still sends its own.
// @subject packages/inference/src/plan/turns.ts
// @subject packages/inference/src/backends/language-model/prompt.ts
import type { ProviderExecutedItem } from "@orb/contracts/chat";
import { mintToolCallId } from "@orb/contracts/chat";
import type { EndpointFeatures, RouteOrigin } from "@orb/contracts/inference";
import { routeOriginOf } from "@orb/contracts/inference";
import type { ChatEvent, ChatHistoryMessage } from "@orb/inference";
import { providerItemPart, textPart } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { transcriptConnection } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { REPLAY_DROP_FIELD } from "#inference/contract/compose.ts";
import { createRuntimeRoot, generationCapability, wireConnection } from "../../roles/runtime.fixtures.ts";

const REPLY_FRAME = { candidates: [{ content: { role: "model", parts: [{ text: "Done." }] }, finishReason: "STOP" }] };
const bodySchema = z.object({ contents: z.array(z.object({ role: z.string(), parts: z.array(z.unknown()) })) });
const SEARCH = mintToolCallId("srvtoolu_1");
const RUN = mintToolCallId("exec_1");

interface Origins {
  readonly google: RouteOrigin;
  readonly anthropic: RouteOrigin;
}

/** One Gemini turn over the history `items` builds from the two routes' origins: the body it sent and its events. */
async function geminiTurn(
  items: (origins: Origins) => readonly ProviderExecutedItem[],
  declaredFeatures: Pick<EndpointFeatures, "providerItemReplay"> = {},
): Promise<{ readonly body: string; readonly events: readonly ChatEvent[] }> {
  const bodies: z.infer<typeof bodySchema>[] = [];
  await using root = await createRuntimeRoot({
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "GET") {
        return Response.json({ models: [] });
      }
      bodies.push(bodySchema.parse(await request.json()));
      return new Response(`data: ${JSON.stringify(REPLY_FRAME)}\n\n`, { headers: { "content-type": "text/event-stream" } });
    },
  });
  const gemini = await wireConnection(root, {
    task: "chat",
    providerId: "google",
    model: "gemini-3.8-flash",
    capability: generationCapability(),
    declaredFeatures,
  });
  const claude = await wireConnection(root, { task: "chat", providerId: "anthropic", model: "claude-opus-5-5", baseUrl: null, key: "sk-ant-not-a-real-key" });
  const stored = items({ google: routeOriginOf(gemini.route), anthropic: routeOriginOf(claude.route) });
  const turn = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(gemini),
    params: {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [
      { role: "user", content: [textPart("Weather in Paris?")] },
      { role: "assistant", content: [...stored.map(providerItemPart), textPart("18C.")] },
      { role: "user", content: [textPart("And now?")] },
    ] satisfies ChatHistoryMessage[],
  });
  return { body: JSON.stringify(bodies[0]?.contents ?? []), events: turn.events };
}

function dropped(events: readonly ChatEvent[]): readonly ChatEvent[] {
  return events.filter((event) => event.kind === "warning" && event.field === REPLAY_DROP_FIELD.providerExecuted);
}

test("a Gemini route drops an Anthropic web search by name and never sends it, and still sends its own code run", async () => {
  const foreign = await geminiTurn(({ anthropic }) => [
    { type: "tool-call", toolCallId: SEARCH, toolName: "web_search", input: '{"query":"Paris weather"}', origin: anthropic },
    { type: "tool-result", toolCallId: SEARCH, toolName: "web_search", result: [{ url: "https://weather.example" }], isError: false, origin: anthropic },
  ]);
  expect(foreign.body).not.toContain("web_search");
  expect(foreign.body).not.toContain("srvtoolu_1");
  expect(foreign.body).toContain("18C.");
  expect(dropped(foreign.events)).toMatchObject([{ route: { provider: "google" }, message: expect.stringContaining("anthropic") }]);

  // Control: an item of the route's own origin rides as the protocol's own block, and nothing is named.
  const own = await geminiTurn(({ google }) => [
    { type: "tool-call", toolCallId: RUN, toolName: "code_execution", input: '{"language":"PYTHON","code":"print(1)"}', origin: google },
  ]);
  expect(own.body).toContain("executableCode");
  expect(dropped(own.events)).toEqual([]);
});

test("an item stored with no origin is dropped by name on a route that takes items back", async () => {
  const unplaced = await geminiTurn(() => [
    { type: "tool-call", toolCallId: RUN, toolName: "code_execution", input: '{"language":"PYTHON","code":"print(1)"}' },
  ]);
  expect(unplaced.body).not.toContain("executableCode");
  expect(dropped(unplaced.events)).toMatchObject([{ route: { provider: "google" } }]);
});

test("a Gemini route stated to take no provider item drops even its own origin's item by name", async () => {
  const refused = await geminiTurn(
    ({ google }) => [{ type: "tool-call", toolCallId: RUN, toolName: "code_execution", input: '{"language":"PYTHON","code":"print(1)"}', origin: google }],
    { providerItemReplay: "none" },
  );
  expect(refused.body).not.toContain("executableCode");
  expect(dropped(refused.events)).toMatchObject([{ route: { provider: "google" } }]);
});
