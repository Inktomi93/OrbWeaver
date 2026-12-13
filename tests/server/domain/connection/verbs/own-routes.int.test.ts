// A connection on a user's own server states which protocols that server answers, and its resolve offers exactly those
// routes: chat completions, Responses and Anthropic Messages, each on its own wire. A server answering Messages first
// lists its models through the Anthropic list. A picked server type lends its routes at the write and its features at
// the resolve, while the connection's own statements still win. The doors refuse a route outside the three protocols,
// a server type that is not a built-in local server, and either statement on a hosted row. Every read past the resolve
// reads the connection's own routes too: the kind read and the capability view, the held list's retirement, the inspect
// that forgets the list, and the write that states a fact for an own route.
// @subject packages/server/src/domain/connection/substrate/connection-patch.ts

import type { ConnectionRoute, DeclaredCapability, ProviderDef } from "@orb/contracts/inference";
import {
  borrowedRoutes,
  CONNECTION_OP_CODES,
  CUSTOM_OPENAI_PROVIDER_ID,
  DIALECT,
  declaredPathSchema,
  OPENAI_PROVIDER_ID,
  providerIdSchema,
  serverTypeRowOf,
  VLLM_PROVIDER_ID,
  WIRE,
} from "@orb/contracts/inference";
import { makeProviderRow, nonEmpty, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import { capabilityReadOf, SECRET_BOX_TEST_KEY } from "@orb/testkit/node/helpers";

const BOX_BASE = "http://box.acme.test/v1";
const MODEL = "box-model";
const CUSTOM = CUSTOM_OPENAI_PROVIDER_ID;
const ANTHROPIC_VERSION_HEADER = "anthropic-version";
// Each list states the model's retirement in its own field.
const RETIRES = "2031-01-01";
const refusal = { code: "BAD_REQUEST", cause: { code: CONNECTION_OP_CODES.declaredRouteIncoherent } };

const CHAT: ConnectionRoute = { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["chat-completions"] };
const RESPONSES: ConnectionRoute = { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["responses"] };
const MESSAGES: ConnectionRoute = { wire: WIRE.anthropicMessages, apis: ["anthropic-messages"] };

/** The built-in local server row a pick lends from. */
function serverRowOf(id: Parameters<typeof serverTypeRowOf>[0]): ProviderDef {
  const row = serverTypeRowOf(id);
  if (row === undefined) {
    throw new Error(`${id} is a built-in server type`);
  }
  return row;
}

const owning = (extra: Partial<DeclaredCapability>): DeclaredCapability => ({ kind: "generation", server: { detectServer: false }, ...extra });

interface Dial {
  readonly path: string;
  readonly anthropicVersion: string | null;
}

/** A root whose every host is one public address and whose every model list names {@link MODEL}, in the shape both the
 *  OpenAI and the Anthropic list read; each request lands in `dials`. */
async function newRoot(dials: Dial[]): Promise<ServerTestHarness> {
  const scripted: typeof fetch = (input, init) => {
    const request = new Request(input, init);
    dials.push({ path: new URL(request.url).pathname, anthropicVersion: request.headers.get(ANTHROPIC_VERSION_HEADER) });
    const retires = request.headers.has(ANTHROPIC_VERSION_HEADER) ? { ["retires_at"]: RETIRES } : { ["shutdown_date"]: RETIRES };
    return Promise.resolve(Response.json({ object: "list", data: [{ id: MODEL, object: "model", type: "model", ...retires }], ["has_more"]: false }));
  };
  return await createServerHarness({
    startJobs: false,
    secretBoxKey: SECRET_BOX_TEST_KEY,
    providerFetch: scripted,
    networkExecution: { fetch: scripted, resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
  });
}

test("a Custom connection that ticks Responses and Messages resolves three routes, and a pin takes the Messages one", async () => {
  await using root = await newRoot([]);
  const principal = await root.principalFor(root.ownerId);
  const caller = await root.internalCallerFor(root.ownerId);
  const declared = owning({ ownRoutes: [CHAT, RESPONSES, MESSAGES] });
  const row = await caller.connection.create({ providerId: CUSTOM, credentialId: null, baseUrl: BOX_BASE, model: MODEL, declared });
  expect(row.declared?.ownRoutes).toEqual([CHAT, RESPONSES, MESSAGES]);

  const { resolved } = await root.services.connection.resolve({
    reach: "full",
    principal,
    task: "chat",
    connectionId: row.id,
    signal: new AbortController().signal,
  });
  expect(resolved.routes?.map((route) => [route.wire, route.api])).toEqual([
    ["openai-compat", "chat-completions"],
    ["openai-compat", "responses"],
    ["anthropic-messages", "anthropic-messages"],
  ]);

  // A pin names an api the row alone does not speak; the connection's own Messages route admits it and carries the turn.
  const pinned = await caller.connection.update({ connectionId: row.id, patch: { api: "anthropic-messages" } });
  const onMessages = await root.services.connection.resolve({
    reach: "full",
    principal,
    task: "summarize",
    connectionId: pinned.id,
    signal: new AbortController().signal,
  });
  expect([onMessages.resolved.wire, onMessages.resolved.api]).toEqual(["anthropic-messages", "anthropic-messages"]);
  // Dropping the route the pin names is refused: the pin would name a protocol the server no longer answers.
  await expect(caller.connection.update({ connectionId: row.id, patch: { declared: owning({ ownRoutes: [CHAT] }) } })).rejects.toMatchObject({
    code: "BAD_REQUEST",
    cause: { code: CONNECTION_OP_CODES.apiIncoherent },
  });
});

test("a server answering Messages first lists its models through the Anthropic list", async () => {
  const dials: Dial[] = [];
  await using root = await newRoot(dials);
  const caller = await root.internalCallerFor(root.ownerId);
  const row = await caller.connection.create({
    providerId: CUSTOM,
    credentialId: null,
    baseUrl: BOX_BASE,
    model: MODEL,
    declared: owning({ ownRoutes: [MESSAGES, CHAT] }),
  });
  const listing = await caller.connection.catalogModels({ connectionId: row.id });
  expect(listing.listed ? listing.models.map((entry) => entry.id) : listing).toEqual([MODEL]);
  // The dial carried the Anthropic list's version header, so the list came through that reader.
  expect(dials.some((dial) => dial.anthropicVersion !== null)).toBe(true);
});

test("a picked vLLM server lends its routes and features, and the connection's own envelope and sampling still win", async () => {
  await using root = await newRoot([]);
  const principal = await root.principalFor(root.ownerId);
  const caller = await root.internalCallerFor(root.ownerId);
  const sampling = { temperature: { min: 0, max: 1.5 }, minP: { min: 0, max: 1 } };
  const row = await caller.connection.create({
    providerId: CUSTOM,
    credentialId: null,
    baseUrl: BOX_BASE,
    model: MODEL,
    declared: {
      kind: "generation",
      serverType: VLLM_PROVIDER_ID,
      server: { detectServer: false },
      generation: { sampling },
      routes: [{ route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { samplerEnvelope: "vllm-xargs" } }],
    },
  });
  // The pick wrote vLLM's protocols onto the connection, so what it answers is stored rather than inferred later.
  expect(row.declared?.ownRoutes).toEqual(borrowedRoutes(serverRowOf(VLLM_PROVIDER_ID)));

  const { resolved } = await root.services.connection.resolve({
    reach: "full",
    principal,
    task: "chat",
    connectionId: row.id,
    signal: new AbortController().signal,
  });
  expect(resolved.routes).toHaveLength(3);
  // vLLM's chat route tokenizes at its own endpoint and spells its thinking budget; the Custom row states neither.
  expect([resolved.api, resolved.features.tokenizeApi, resolved.features.reasoningBudgetField]).toEqual(["chat-completions", "vllm", "thinking_token_budget"]);
  expect(resolved.features.samplerEnvelope).toBe("vllm-xargs");
  expect(resolved.capability.kind === "generation" ? resolved.capability.generation.sampling : null).toEqual(sampling);
});

test("a route outside the three protocols, an unknown server type and either statement on a hosted row are refused", async () => {
  await using root = await newRoot([]);
  const caller = await root.internalCallerFor(root.ownerId);
  const onCustom = (declared: DeclaredCapability): Promise<unknown> =>
    caller.connection.create({ providerId: CUSTOM, credentialId: null, baseUrl: BOX_BASE, model: MODEL, declared });
  const secondPath: ConnectionRoute = { wire: WIRE.anthropicMessages, apis: ["anthropic-messages"], path: declaredPathSchema.parse("/v2") };
  // The positive control: a Messages route on a path of its own is one of the three protocols.
  await expect(onCustom(owning({ ownRoutes: [CHAT, secondPath] }))).resolves.toMatchObject({ providerId: CUSTOM });

  const refusedRoutes: readonly ConnectionRoute[] = [
    { wire: WIRE.agentSdk, apis: ["agent-sdk"] },
    { wire: WIRE.googleGenerativeAi, apis: ["google-generative-ai"] },
    { wire: WIRE.anthropicMessages, apis: [] },
  ];
  for (const route of refusedRoutes) {
    await expect(
      root.services.connection.create({
        principal: await root.principalFor(root.ownerId),
        providerId: CUSTOM,
        credentialId: null,
        baseUrl: BOX_BASE,
        model: MODEL,
        declared: owning({ ownRoutes: [route] }),
      }),
    ).rejects.toMatchObject({
      code: CONNECTION_OP_CODES.declaredRouteIncoherent,
    });
  }
  await expect(onCustom(owning({ serverType: providerIdSchema.parse(OPENAI_PROVIDER_ID) }))).rejects.toMatchObject(refusal);
  await expect(
    caller.connection.create({ providerId: OPENAI_PROVIDER_ID, credentialId: null, baseUrl: null, model: MODEL, declared: owning({ ownRoutes: [CHAT] }) }),
  ).rejects.toMatchObject(refusal);
});

test("a Messages-first server's kind read warms the Anthropic list its resolve reads", async () => {
  const dials: Dial[] = [];
  await using root = await newRoot(dials);
  const caller = await root.internalCallerFor(root.ownerId);
  const row = await caller.connection.create({
    providerId: CUSTOM,
    credentialId: null,
    baseUrl: BOX_BASE,
    model: MODEL,
    declared: owning({ ownRoutes: [MESSAGES, CHAT] }),
  });
  const viewed = capabilityReadOf(await caller.connection.capabilities({ connectionId: row.id, reach: "full" }));
  expect(viewed.route).toMatchObject({ wire: "anthropic-messages", api: "anthropic-messages" });
  // The positive control: the read dialed a list. Every dial is the Anthropic one; the row's OpenAI list is never read.
  expect(dials.length).toBeGreaterThan(0);
  expect(nonEmpty(dials).filter((dial) => dial.anthropicVersion === null)).toEqual([]);
});

/** A server row whose one route answers Messages, so its catalog reader is none and it detects no server. */
async function messagesOnlyRow(root: ServerTestHarness): Promise<ProviderDef> {
  const row = makeProviderRow("acme-messages", { wire: WIRE.anthropicMessages, dialect: undefined, apis: ["anthropic-messages"] });
  await root.services.connection.createAdminProvider({ principal: await root.principalFor(root.ownerId), provider: row });
  return row;
}

test("a chat route a connection adds to a Messages-only server row serves embedding, reads the list's retirement and is re-detected on inspect", async () => {
  const dials: Dial[] = [];
  await using root = await newRoot(dials);
  const caller = await root.internalCallerFor(root.ownerId);
  const row = await messagesOnlyRow(root);
  const onChat = (declared: DeclaredCapability): ReturnType<typeof caller.connection.create> =>
    caller.connection.create({ providerId: row.id, credentialId: null, baseUrl: BOX_BASE, model: MODEL, declared });

  // The row's Messages route serves no embedding task; the connection's own chat route does.
  const embedder = await onChat({ kind: "embedding", server: { detectServer: false }, ownRoutes: [CHAT] });
  await expect(caller.connection.capabilities({ connectionId: embedder.id, reach: "full" })).resolves.toMatchObject({ route: { api: null } });
  // The control: without the own route the same model serves no task.
  const bare = await caller.connection.create({ providerId: row.id, credentialId: null, baseUrl: BOX_BASE, model: MODEL, declared: { kind: "embedding" } });
  await expect(caller.connection.capabilities({ connectionId: bare.id, reach: "full" })).rejects.toMatchObject({ code: "FORBIDDEN" });

  // An own Messages route lists through the Anthropic list, whose row states the model's retirement; the row itself
  // reads no list.
  const messages = await onChat(owning({ ownRoutes: [MESSAGES] }));
  capabilityReadOf(await caller.connection.capabilities({ connectionId: messages.id, reach: "full" }));
  expect((await caller.connection.get({ connectionId: messages.id })).retirement).toEqual({ date: RETIRES });

  // An own chat route's server is one the row detects, so inspecting forgets its detect answer and the inspect detects
  // again.
  const chat = await onChat(owning({ server: { detectServer: true }, ownRoutes: [CHAT] }));
  const firstRead = dials.length;
  capabilityReadOf(await caller.connection.capabilities({ connectionId: chat.id, reach: "full" }));
  const detected = dials.slice(firstRead).map((dial) => dial.path);
  const before = dials.length;
  await caller.connection.inspectEndpoint({ connectionId: chat.id });
  // The control: the first read dialed more than the list, the server's own detect paths among them.
  expect(new Set(detected).size).toBeGreaterThan(1);
  expect(dials.slice(before).map((dial) => dial.path)).toEqual(expect.arrayContaining(detected));
});

test("a fact stated for an own Responses route is admitted and stays on that route", async () => {
  await using root = await newRoot([]);
  const caller = await root.internalCallerFor(root.ownerId);
  const onResponses = { route: { wire: "openai-compat", api: "responses", path: null }, extras: { seed: 2 } } as const;
  const row = await caller.connection.create({
    providerId: CUSTOM,
    credentialId: null,
    baseUrl: BOX_BASE,
    model: MODEL,
    declared: owning({ ownRoutes: [CHAT, RESPONSES], routes: [onResponses] }),
  });
  expect(row.declared?.routes).toEqual([onResponses]);
  // The control: without the own Responses route the server answers no such key, and the same entry is refused.
  await expect(
    caller.connection.create({
      providerId: CUSTOM,
      credentialId: null,
      baseUrl: BOX_BASE,
      model: MODEL,
      declared: owning({ ownRoutes: [CHAT], routes: [onResponses] }),
    }),
  ).rejects.toMatchObject(refusal);
});

test("inspect runs on the first own route whose wire inspects, so a Messages-first server that also ticks chat completions is tested through chat", async () => {
  await using root = await newRoot([]);
  const caller = await root.internalCallerFor(root.ownerId);
  const create = (ownRoutes: ConnectionRoute[]): ReturnType<typeof caller.connection.create> =>
    caller.connection.create({ providerId: CUSTOM, credentialId: null, baseUrl: BOX_BASE, model: MODEL, declared: owning({ ownRoutes }) });

  const both = await create([MESSAGES, CHAT]);
  const inspection = await caller.connection.inspectEndpoint({ connectionId: both.id });
  expect(inspection.request.url).toContain("/chat/completions");

  // The control: a server that answers Messages alone has no route whose wire inspects.
  const messagesOnly = await create([MESSAGES]);
  await expect(caller.connection.inspectEndpoint({ connectionId: messagesOnly.id })).rejects.toMatchObject({ cause: { kind: "invalid", retryable: false } });
});

test("a draft that states Messages first lists through the Anthropic list, and a hosted draft that states routes is refused as create refuses it", async () => {
  const dials: Dial[] = [];
  await using root = await newRoot(dials);
  const caller = await root.internalCallerFor(root.ownerId);
  const draft = { providerId: CUSTOM, baseUrl: BOX_BASE };

  // The control: with no statement the draft lists as the row does, through the OpenAI list.
  const plain = await caller.connection.draftCatalogModels(draft);
  expect(plain.listed ? plain.models.map((entry) => entry.id) : plain).toEqual([MODEL]);
  expect(nonEmpty(dials).filter((dial) => dial.anthropicVersion !== null)).toEqual([]);

  const own = await caller.connection.draftCatalogModels({ ...draft, declared: { ownRoutes: [MESSAGES] } });
  expect(own.listed ? own.models.map((entry) => entry.id) : own).toEqual([MODEL]);
  expect(dials.some((dial) => dial.anthropicVersion !== null)).toBe(true);

  // A picked server type lends its routes to the draft as it does at the write.
  const picked = await caller.connection.draftCatalogModels({ ...draft, declared: { serverType: VLLM_PROVIDER_ID } });
  expect(picked.listed).toBe(true);

  // A draft that lists is a draft that saves: the refusals of `create` hold here.
  await expect(caller.connection.draftCatalogModels({ providerId: OPENAI_PROVIDER_ID, declared: { ownRoutes: [CHAT] } })).rejects.toMatchObject(refusal);
  await expect(caller.connection.draftCatalogModels({ ...draft, declared: { serverType: providerIdSchema.parse(OPENAI_PROVIDER_ID) } })).rejects.toMatchObject(
    refusal,
  );
});

test("changing the server type on a saved connection lends the new type's routes and keeps the connection's own statements", async () => {
  await using root = await newRoot([]);
  const caller = await root.internalCallerFor(root.ownerId);
  const sampling = { temperature: { min: 0, max: 1.5 } };
  const onResponses = { route: { wire: "openai-compat", api: "responses", path: null }, extras: { seed: 2 } } as const;
  const saved = await caller.connection.create({
    providerId: CUSTOM,
    credentialId: null,
    baseUrl: BOX_BASE,
    model: MODEL,
    declared: { kind: "generation", server: { detectServer: false }, serverType: VLLM_PROVIDER_ID, generation: { sampling }, routes: [onResponses] },
  });
  expect(saved.declared?.ownRoutes).toEqual(borrowedRoutes(serverRowOf(VLLM_PROVIDER_ID)));

  // The editor sends the block without the stored routes and names the new type; the write lends the new type's routes.
  const { ownRoutes: _lent, serverType: _picked, ...kept } = saved.declared ?? {};
  const ollama = providerIdSchema.parse("ollama");
  const ollamaRow = serverRowOf(ollama);
  const changed = await caller.connection.update({ connectionId: saved.id, patch: { declared: { ...kept, serverType: ollama } } });
  expect(changed.declared?.serverType).toBe(ollama);
  expect(changed.declared?.ownRoutes).toEqual(borrowedRoutes(ollamaRow));
  // The user's facts, and their statement for a route that is gone, stay as stored; the editor names that entry stale.
  expect(changed.declared?.generation?.sampling).toEqual(sampling);
  expect(changed.declared?.routes).toEqual([onResponses]);

  // The control: routes the block states itself are the user's own and win over the type's, so a pick never overwrites them.
  const own = await caller.connection.update({ connectionId: saved.id, patch: { declared: { ...kept, serverType: ollama, ownRoutes: [CHAT] } } });
  expect(own.declared?.ownRoutes).toEqual([CHAT]);
  const { ownRoutes: _stated, ...withType } = own.declared ?? {};
  const lent = await caller.connection.update({ connectionId: saved.id, patch: { declared: withType } });
  expect(lent.declared?.ownRoutes).toEqual(borrowedRoutes(ollamaRow));

  // Back to the row as it is: the write states no routes, and the connection follows the row.
  const { ownRoutes: _own, serverType: _type, ...bare } = changed.declared ?? {};
  const reset = await caller.connection.update({ connectionId: saved.id, patch: { declared: bare } });
  expect(reset.declared?.serverType).toBeUndefined();
  expect(reset.declared?.ownRoutes).toBeUndefined();
  expect(reset.declared?.generation?.sampling).toEqual(sampling);
});
