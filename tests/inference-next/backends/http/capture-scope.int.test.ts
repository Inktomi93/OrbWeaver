// @subject packages/inference-next/src/index.ts
// @subject packages/inference-next/src/backends/v4/fetch.ts
// Wire capture scoped to a route or a connection, through the real server root over the rebuilt runtime. A runtime built
// `captureWireScoped` captures nothing until its control is armed; a route target captures that route's next turns and
// leaves another route's turns uncaptured; a connection target does the same by connection; and a runtime built without
// the flag is the server-wide switch and captures every turn. Each entry the ring holds names the route that produced it.
import { wireCapturesResponseSchema } from "@orb/contracts/debug";
import type { Resolved } from "@orb/inference-next";
import { createInferenceRuntime, toChatRequest } from "@orb/inference-next";
import type { ChatId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { seedRecallRoom } from "@orb/testkit/node/composed";
import type { ChatRoute } from "../../conformance/runtime.fixtures.ts";
import { chatCapability, conformanceRoot, hostedScript, modelForWire } from "../../conformance/runtime.fixtures.ts";
import { eventResponse, scriptedResponses } from "../../conformance/transport.fixtures.ts";
import { wireConnection } from "../../roles/runtime.fixtures.ts";

const OPENAI_ROUTE: ChatRoute = { wire: "openai-compat", api: "chat-completions" };
const ANTHROPIC_ROUTE: ChatRoute = { wire: "anthropic-messages", api: "anthropic-messages" };
const OPENAI_PROVIDER = "custom-openai";
const ANTHROPIC_PROVIDER = "anthropic";
const SCRIPT = { deltas: ["ok"], stop: "stop", tokensIn: 5, tokensOut: 1 } as const;

type Control = NonNullable<Awaited<ReturnType<typeof createInferenceRuntime>>["wireCapture"]>;

/** The replies a turn on each route consumes, in the order the case sends them. */
function replies(routes: readonly ChatRoute[]): readonly (() => Response)[] {
  return routes.map((route) => () => eventResponse(hostedScript(route, route.wire === "anthropic-messages" ? { ...SCRIPT, stop: "end_turn" } : SCRIPT)));
}

function connectionOn(root: ServerTestHarness, route: ChatRoute, providerId: string): Promise<Resolved<"chat">> {
  return wireConnection(root, { task: "chat", providerId, model: modelForWire(route.wire), api: route.api, capability: chatCapability() });
}

async function sendTurn(root: ServerTestHarness, connection: Resolved<"chat">, chatId: ChatId): Promise<void> {
  await root.app.runtime.executor.runChatTurn(
    toChatRequest({
      connection,
      params: {},
      systemPrompt: { static: "You are a fixture.", dynamic: "" },
      history: [{ role: "user", content: [{ type: "text", text: "Hello." }] }],
      chatId,
      signal: new AbortController().signal,
    }),
  );
}

/** The route each ring entry for the chat names, oldest first. */
async function capturedRoutes(root: ServerTestHarness, chatId: ChatId): Promise<readonly string[]> {
  const response = await root.http.request(`/api/_debug/wire/captures?chatId=${chatId}`);
  expect(response.status).toBe(200);
  return wireCapturesResponseSchema
    .parse(await response.json())
    .captures.map((entry) => `${entry.wire}/${entry.api}/${entry.providerId}`)
    .toReversed();
}

const OPENAI_ENTRY = `${OPENAI_ROUTE.wire}/${OPENAI_ROUTE.api}/${OPENAI_PROVIDER}`;
const ANTHROPIC_ENTRY = `${ANTHROPIC_ROUTE.wire}/${ANTHROPIC_ROUTE.api}/${ANTHROPIC_PROVIDER}`;

test("a scoped runtime captures the armed route and connection for their turns and nothing else", async () => {
  using plans = new DisposableStack();
  let control: Control | undefined;
  await using root = await conformanceRoot({
    inferenceRuntime: async (deps) => {
      const runtime = await createInferenceRuntime({ ...deps, captureWireScoped: true });
      control = runtime.wireCapture;
      return runtime;
    },
    providerFetch: plans.use(scriptedResponses(replies([OPENAI_ROUTE, OPENAI_ROUTE, ANTHROPIC_ROUTE, ANTHROPIC_ROUTE, OPENAI_ROUTE, OPENAI_ROUTE]))).execute,
  });
  if (control === undefined) {
    throw new Error("a runtime built captureWireScoped hands its capture control back");
  }
  const chatId = await seedRecallRoom(await root.internalCallerFor(root.ownerId));
  const openai = await connectionOn(root, OPENAI_ROUTE, OPENAI_PROVIDER);
  const anthropic = await connectionOn(root, ANTHROPIC_ROUTE, ANTHROPIC_PROVIDER);

  await sendTurn(root, openai, chatId);
  expect(await capturedRoutes(root, chatId), "nothing is armed").toEqual([]);

  control.arm({ route: { wire: "anthropic-messages" } }, 1);
  await sendTurn(root, openai, chatId);
  expect(await capturedRoutes(root, chatId), "the armed route is not this turn's").toEqual([]);
  await sendTurn(root, anthropic, chatId);
  expect(await capturedRoutes(root, chatId), "the armed route's turn, naming its route").toEqual([ANTHROPIC_ENTRY]);
  await sendTurn(root, anthropic, chatId);
  expect(await capturedRoutes(root, chatId), "the route's budget is one turn").toEqual([ANTHROPIC_ENTRY]);

  control.arm({ connectionId: openai.connectionId }, 1);
  await sendTurn(root, openai, chatId);
  expect(await capturedRoutes(root, chatId), "the armed connection's turn").toEqual([ANTHROPIC_ENTRY, OPENAI_ENTRY]);
  await sendTurn(root, openai, chatId);
  expect(await capturedRoutes(root, chatId), "the connection's budget is one turn").toEqual([ANTHROPIC_ENTRY, OPENAI_ENTRY]);
});

test("a runtime built without the scoped flag is the server-wide switch and captures every turn", async () => {
  using plans = new DisposableStack();
  await using root = await conformanceRoot({
    providerFetch: plans.use(scriptedResponses(replies([OPENAI_ROUTE, ANTHROPIC_ROUTE]))).execute,
  });
  const chatId = await seedRecallRoom(await root.internalCallerFor(root.ownerId));
  await sendTurn(root, await connectionOn(root, OPENAI_ROUTE, OPENAI_PROVIDER), chatId);
  await sendTurn(root, await connectionOn(root, ANTHROPIC_ROUTE, ANTHROPIC_PROVIDER), chatId);
  expect(await capturedRoutes(root, chatId)).toEqual([OPENAI_ENTRY, ANTHROPIC_ENTRY]);
});
