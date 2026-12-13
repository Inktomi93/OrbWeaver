// @subject packages/server/src/foundation/observability/debug/routes.ts
// @subject packages/inference/src/backends/http/capture-scope.ts
// Wire capture scoped to a route or a connection, through the composed root and its debug routes. With
// `WIRE_CAPTURE=scoped` nothing is captured until `/api/_debug/wire/capture/arm` arms a target; a route target captures
// that route's next turns and leaves another route's turns uncaptured; a connection target does the same by connection;
// and `WIRE_CAPTURE=on` is the server-wide switch, which captures every turn and arms nothing. Each entry the ring holds
// names the route that produced it, and the armed state lists only targets with turns left.

import type { CaptureTarget, WireCaptureScopeResponse } from "@orb/contracts/debug";
import { WIRE_CAPTURE_SCOPE_ROUTES, WIRE_CAPTURES_ROUTE, wireCaptureScopeResponseSchema, wireCapturesResponseSchema } from "@orb/contracts/debug";
import { CUSTOM_OPENAI_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import type { Resolved } from "@orb/inference";
import { toChatRequest } from "@orb/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import type { ChatId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { seedRecallRoom } from "@orb/testkit/node/composed";
import type { ChatRoute } from "../../conformance/runtime.fixtures.ts";
import { chatCapability, conformanceRoot, hostedScript, modelForWire } from "../../conformance/runtime.fixtures.ts";
import { eventResponse, scriptedResponses } from "../../conformance/transport.fixtures.ts";
import { wireConnection } from "../../roles/runtime.fixtures.ts";

const OPENAI_ROUTE: ChatRoute = { wire: WIRE.openaiCompat, api: "chat-completions" };
const ANTHROPIC_ROUTE: ChatRoute = { wire: WIRE.anthropicMessages, api: "anthropic-messages" };
const OPENAI_PROVIDER = CUSTOM_OPENAI_PROVIDER_ID;
const ANTHROPIC_PROVIDER = "anthropic";
const SCRIPT = { deltas: ["ok"], stop: "stop", tokensIn: 5, tokensOut: 1 } as const;

/** The replies a turn on each route consumes, in the order the case sends them. */
function replies(routes: readonly ChatRoute[]): readonly (() => Response)[] {
  return routes.map((route) => () => eventResponse(hostedScript(route, route.wire === WIRE.anthropicMessages ? { ...SCRIPT, stop: "end_turn" } : SCRIPT)));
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

/** POST one of the scope's two writes, as an operator's JSON client does, and read the armed state it answers with. */
async function scopeWrite(
  root: ServerTestHarness,
  path: "arm" | "disarm",
  body: { readonly target: CaptureTarget; readonly turns: number } | Record<string, never>,
): Promise<{ readonly status: number; readonly scoped: boolean | undefined }> {
  const response = await root.http.request(WIRE_CAPTURE_SCOPE_ROUTES[path], {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const parsed = wireCaptureScopeResponseSchema.safeParse(await response.json());
  return { status: response.status, scoped: parsed.success ? parsed.data.scoped : undefined };
}

/** The armed state `GET /api/_debug/wire/capture` answers with. */
async function armedState(root: ServerTestHarness): Promise<WireCaptureScopeResponse["armed"]> {
  const response = await root.http.request(WIRE_CAPTURE_SCOPE_ROUTES.state);
  expect(response.status).toBe(HTTP_STATUS.ok);
  return wireCaptureScopeResponseSchema.parse(await response.json()).armed;
}

const arm = (root: ServerTestHarness, target: CaptureTarget, turns: number): ReturnType<typeof scopeWrite> => scopeWrite(root, "arm", { target, turns });

/** The route each ring entry for the chat names, oldest first. */
async function capturedRoutes(root: ServerTestHarness, chatId: ChatId): Promise<readonly string[]> {
  const response = await root.http.request(`${WIRE_CAPTURES_ROUTE}?chatId=${chatId}`);
  expect(response.status).toBe(HTTP_STATUS.ok);
  return wireCapturesResponseSchema
    .parse(await response.json())
    .captures.map((entry) => `${entry.wire}/${entry.api}/${entry.providerId}`)
    .toReversed();
}

const OPENAI_ENTRY = `${OPENAI_ROUTE.wire}/${OPENAI_ROUTE.api}/${OPENAI_PROVIDER}`;
const ANTHROPIC_ENTRY = `${ANTHROPIC_ROUTE.wire}/${ANTHROPIC_ROUTE.api}/${ANTHROPIC_PROVIDER}`;

test("a scoped server captures the armed route and connection for their turns and nothing else", async () => {
  using plans = new DisposableStack();
  await using root = await conformanceRoot({
    wireCapture: "scoped",
    providerFetch: plans.use(scriptedResponses(replies([OPENAI_ROUTE, OPENAI_ROUTE, ANTHROPIC_ROUTE, ANTHROPIC_ROUTE, OPENAI_ROUTE, OPENAI_ROUTE]))).execute,
  });
  const chatId = await seedRecallRoom(await root.internalCallerFor(root.ownerId));
  const openai = await connectionOn(root, OPENAI_ROUTE, OPENAI_PROVIDER);
  const anthropic = await connectionOn(root, ANTHROPIC_ROUTE, ANTHROPIC_PROVIDER);

  await sendTurn(root, openai, chatId);
  expect(await capturedRoutes(root, chatId), "nothing is armed").toEqual([]);

  expect(await arm(root, { route: { wire: WIRE.anthropicMessages } }, 1)).toEqual({ status: HTTP_STATUS.ok, scoped: true });
  await sendTurn(root, openai, chatId);
  expect(await capturedRoutes(root, chatId), "the armed route is not this turn's").toEqual([]);
  await sendTurn(root, anthropic, chatId);
  expect(await capturedRoutes(root, chatId), "the armed route's turn, naming its route").toEqual([ANTHROPIC_ENTRY]);
  await sendTurn(root, anthropic, chatId);
  expect(await capturedRoutes(root, chatId), "the route's budget is one turn").toEqual([ANTHROPIC_ENTRY]);

  expect(await arm(root, { connectionId: openai.connectionId }, 1)).toEqual({ status: HTTP_STATUS.ok, scoped: true });
  await sendTurn(root, openai, chatId);
  expect(await capturedRoutes(root, chatId), "the armed connection's turn").toEqual([ANTHROPIC_ENTRY, OPENAI_ENTRY]);
  await sendTurn(root, openai, chatId);
  expect(await capturedRoutes(root, chatId), "the connection's budget is one turn").toEqual([ANTHROPIC_ENTRY, OPENAI_ENTRY]);
});

test("the server-wide switch captures every turn and refuses to arm a scope", async () => {
  using plans = new DisposableStack();
  await using root = await conformanceRoot({
    providerFetch: plans.use(scriptedResponses(replies([OPENAI_ROUTE, ANTHROPIC_ROUTE]))).execute,
  });
  const chatId = await seedRecallRoom(await root.internalCallerFor(root.ownerId));
  await sendTurn(root, await connectionOn(root, OPENAI_ROUTE, OPENAI_PROVIDER), chatId);
  await sendTurn(root, await connectionOn(root, ANTHROPIC_ROUTE, ANTHROPIC_PROVIDER), chatId);
  expect(await capturedRoutes(root, chatId)).toEqual([OPENAI_ENTRY, ANTHROPIC_ENTRY]);
  expect((await arm(root, { route: { wire: WIRE.openaiCompat } }, 1)).status).toBe(HTTP_STATUS.conflict);
});

test("an armed scope with no turns left, and a disarmed one, capture nothing more", async () => {
  using plans = new DisposableStack();
  await using root = await conformanceRoot({
    wireCapture: "scoped",
    providerFetch: plans.use(scriptedResponses(replies([OPENAI_ROUTE, OPENAI_ROUTE]))).execute,
  });
  const chatId = await seedRecallRoom(await root.internalCallerFor(root.ownerId));
  const openai = await connectionOn(root, OPENAI_ROUTE, OPENAI_PROVIDER);
  // A budget outside the bound is refused before anything is armed.
  expect((await arm(root, { connectionId: openai.connectionId }, 0)).status).toBe(HTTP_STATUS.badRequest);
  expect(await arm(root, { connectionId: openai.connectionId }, 2)).toEqual({ status: HTTP_STATUS.ok, scoped: true });
  expect(await scopeWrite(root, "disarm", {})).toEqual({ status: HTTP_STATUS.ok, scoped: true });
  await sendTurn(root, openai, chatId);
  expect(await capturedRoutes(root, chatId), "the disarmed scope").toEqual([]);
  // The control: the same connection armed again is captured.
  await arm(root, { connectionId: openai.connectionId }, 1);
  await sendTurn(root, openai, chatId);
  expect(await capturedRoutes(root, chatId)).toEqual([OPENAI_ENTRY]);
});

test("a spent target leaves the armed state, and arming again lists only the live targets", async () => {
  using plans = new DisposableStack();
  await using root = await conformanceRoot({
    wireCapture: "scoped",
    providerFetch: plans.use(scriptedResponses(replies([OPENAI_ROUTE]))).execute,
  });
  const chatId = await seedRecallRoom(await root.internalCallerFor(root.ownerId));
  const openai = await connectionOn(root, OPENAI_ROUTE, OPENAI_PROVIDER);
  const byConnection: CaptureTarget = { connectionId: openai.connectionId };
  const byWire: CaptureTarget = { route: { wire: WIRE.anthropicMessages } };
  await arm(root, byConnection, 1);
  // The control: an armed target is listed with its whole budget before its turn.
  expect(await armedState(root)).toEqual([{ target: byConnection, remaining: 1 }]);
  await sendTurn(root, openai, chatId);
  expect(await capturedRoutes(root, chatId)).toEqual([OPENAI_ENTRY]);
  expect(await armedState(root), "the spent target").toEqual([]);
  await arm(root, byWire, 2);
  expect(await armedState(root), "a new arm beside the spent one").toEqual([{ target: byWire, remaining: 2 }]);
});
