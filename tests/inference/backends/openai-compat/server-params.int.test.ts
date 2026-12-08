// The parameters a Custom connection declares ride the chat request body: the preset's stored value (or the declared
// default) under the parameter's body key, beneath the connection's own extras, and only for a parameter this connection
// declares.
// @subject packages/inference/src/plan/server-params.ts
import type { DeclaredCapability, DeclaredParam } from "@orb/contracts/inference";
import { builtinProvider, CUSTOM_OPENAI_PROVIDER_ID, declaredRouteKeysOf, OPENROUTER_PROVIDER_ID, userConnectionSchema } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ChatHistoryMessage } from "@orb/inference";
import type { JsonObject } from "@orb/kit/json";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { openAiServer, resolvedFor, transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

const PROVIDER = CUSTOM_OPENAI_PROVIDER_ID;
const USER_LINE: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "Hello." }] };

const TAU = { type: "slider", key: "tail_free", label: "Tail free", min: 0, max: 10, default: 5 } satisfies DeclaredParam;
const GUIDE = { type: "toggle", key: "guided_json", label: "Guided JSON", default: false } satisfies DeclaredParam;
const MODE = {
  type: "select",
  key: "route_mode",
  label: "Route mode",
  options: [{ value: 0 }, { value: 1, label: "Fast" }],
  default: 0,
} satisfies DeclaredParam;
const NOTE = { type: "text", key: "style_note", label: "Style", default: "plain" } satisfies DeclaredParam;

function declaredOf(params: readonly DeclaredParam[], extras?: JsonObject): DeclaredCapability {
  const provider = builtinProvider(PROVIDER);
  if (provider === undefined) {
    throw new Error(`no built-in provider ${PROVIDER}`);
  }
  return {
    kind: "generation",
    server: { detectServer: false },
    params: [...params],
    ...(extras === undefined ? {} : { routes: declaredRouteKeysOf(provider).map((route) => ({ route, extras })) }),
  };
}

/** One chat turn on a Custom endpoint; the body the endpoint received. */
async function bodyOf(declared: DeclaredCapability, params: UserIntent): Promise<RecordedRequest["body"]> {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({}));
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const connection = await wireConnection(root, { api: "chat-completions", task: "chat", providerId: PROVIDER, model: "params-model", declared });
  await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params,
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [USER_LINE],
  });
  const [first] = recorded;
  if (first === undefined) {
    throw new Error("the turn reached no endpoint");
  }
  return first.body;
}

test("a stored value of each kind of declared parameter reaches the body under its key", async () => {
  const body = await bodyOf(declaredOf([TAU, GUIDE, MODE, NOTE]), {
    serverParams: { [TAU.key]: 7.5, [GUIDE.key]: true, [MODE.key]: 1, [NOTE.key]: "vivid" },
  });
  expect(body).toMatchObject({ [TAU.key]: 7.5, [GUIDE.key]: true, [MODE.key]: 1, [NOTE.key]: "vivid" });
});

test("a parameter the preset states nothing for sends its declared default", async () => {
  const body = await bodyOf(declaredOf([TAU, MODE]), {});
  expect(body).toMatchObject({ [TAU.key]: TAU.default, [MODE.key]: MODE.default });
});

test("a value outside what the declaration allows never reaches the wire as stored: a number is clamped, a stale choice and a wrong type fall back", async () => {
  const body = await bodyOf(declaredOf([TAU, MODE, GUIDE]), { serverParams: { [TAU.key]: 99, [MODE.key]: 7, [GUIDE.key]: "yes" } });
  expect(body).toMatchObject({ [TAU.key]: TAU.max, [MODE.key]: MODE.default, [GUIDE.key]: GUIDE.default });
});

test("a value the preset keeps for a parameter this connection does not declare is not sent", async () => {
  const body = await bodyOf(declaredOf([TAU]), { serverParams: { [TAU.key]: 2, [NOTE.key]: "left over from another server" } });
  expect(body).toHaveProperty([TAU.key], 2);
  expect(body).not.toHaveProperty([NOTE.key]);
});

test("the connection's own extras win over a declared parameter's value on the same key", async () => {
  const body = await bodyOf(declaredOf([TAU], { [TAU.key]: 1 }), { serverParams: { [TAU.key]: 9 } });
  expect(body).toHaveProperty([TAU.key], 1);
});

test("a connection that declares no parameters sends none of the preset's stored values", async () => {
  const body = await bodyOf({ kind: "generation", server: { detectServer: false } }, { serverParams: { [TAU.key]: 9 } });
  expect(body).not.toHaveProperty([TAU.key]);
});

/** One chat turn on `providerId` resolved over an uncommitted edit that declares `params`: the body its server received. */
async function previewedBodyOf(providerId: string, params: readonly DeclaredParam[]): Promise<RecordedRequest["body"]> {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({}));
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const saved = await wireConnection(root, { api: "chat-completions", task: "chat", providerId, model: "params-model" });
  const principal = await root.principalFor(root.ownerId);
  const row = userConnectionSchema.parse(await root.services.connection.get({ principal, connectionId: saved.connectionId }));
  const signal = new AbortController().signal;
  const previewConnection = { ...row, declared: { ...row.declared, params: [...params] } };
  const { resolved } = await root.app.runtime.resolve({ signal, principal, task: "chat", connectionId: saved.connectionId, reach: "held", previewConnection });
  await root.app.runtime.executor.runChatTurn({
    signal,
    connection: transcriptConnection(resolvedFor(resolved, "chat")),
    params: { serverParams: { [TAU.key]: 7 } },
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [USER_LINE],
  });
  return present(recorded[0]).body;
}

// Every write door refuses parameters on a hosted row; the resolve holds the same line for whatever row reaches it, so a
// vendor's server never receives a field the user meant for their own.
test("parameters a hosted connection's row carries never reach its vendor, while an own server's do", async () => {
  expect(await previewedBodyOf(PROVIDER, [TAU])).toHaveProperty([TAU.key], 7);
  expect(await previewedBodyOf(OPENROUTER_PROVIDER_ID, [TAU])).not.toHaveProperty([TAU.key]);
});
