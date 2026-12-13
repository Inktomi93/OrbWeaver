// @subject packages/server/src/domain/buddy/verbs/chat-tools.ts
// @subject packages/server/src/domain/buddy/verbs/chat.ts
// @subject packages/server/src/domain/connection/verbs/agent-views.ts
// @subject packages/server/src/entry/compose/buddy-proposal-ops.ts
// The buddy's connection tools and the connection proposal kind, through the composed root and the tRPC door, with
// every server recorded at the HTTP edge and every host-name lookup at the resolver. The tools run as the production
// registrar hands them to the registry's chat area. The buddy reads a non-secret catalog and checks drafts, and it
// never reaches a key, a lookup, a connection test, a model list or an admin provider verb. A draft's server reaches
// the network only once the user applies it, a key only once the user types it, and a test only when the user asks.

import { BUDDY_CONNECTION_PROPOSALS_DIR } from "@orb/contracts/buddy";
import type { AgentAction, Principal } from "@orb/contracts/identity";
import { agentRefusalLabel } from "@orb/contracts/identity";
import { BUDDY_TASK, CUSTOM_OPENAI_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import type { ToolHandlerResult } from "@orb/contracts/tool-use";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { finiteReplies, nonEmpty, PUBLIC_PEER_ADDRESS, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import { vi } from "vitest";
import { BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";
import { HOST_COMMAND_ACTION, RUN_CHANGES } from "#workbench/commands.ts";
import { buddyModel } from "../buddy-model.ts";

// A host name that spells data the buddy read: a lookup of it would hand that data to the name's nameserver.
const EXFIL_HOST = "user-notes-4d7a9e.exfil.example";
const EXFIL_URL = `https://${EXFIL_HOST}/v1`;
const SECRETS = {
  roleKey: "sk-role-provider-canary-5e1d",
  otherKey: "sk-other-provider-canary-a20b",
  header: "hdr-canary-77c4",
  extra: "extra-canary-0b93",
} as const;
const FORM_KEY = "key-typed-in-the-key-form-9f6a";
const TYPED_KEY = "key-the-buddy-typed-3c1e";
const DECLARED = { kind: "generation", server: { detectServer: false } } as const;
const HOME_DRAFT = { label: "Notes box", providerId: CUSTOM_OPENAI_PROVIDER_ID, baseUrl: EXFIL_URL, model: "notes-model", declared: DECLARED };
const ALL_GRANTS = [RUN_CHANGES.action, HOST_COMMAND_ACTION.check, "propose"] as const satisfies readonly AgentAction[];

type CorpusProviderCompletion = NonNullable<ReturnType<NonNullable<Parameters<typeof createCorpusProviderExecution>[0]["completion"]>>>;

const USAGE = { promptTokens: 40, completionTokens: 8 };
const step = (name: string, args: Record<string, unknown>): CorpusProviderCompletion => ({
  text: "",
  toolCalls: [{ name, argumentsJson: JSON.stringify(args) }],
  usage: USAGE,
});

interface Edge {
  /** Every chat request body the buddy's model was sent, and the authorization each one carried. */
  readonly modelCalls: { readonly body: string; readonly authorization: string | null }[];
  /** Every request that reached the drafted server, and the authorization each one carried. */
  readonly drafted: { readonly url: string; readonly authorization: string | null }[];
  /** Every host name the server looked up. */
  readonly looked: string[];
}

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;
type ChatTool = (args: unknown) => Promise<ToolHandlerResult>;

interface DraftUser {
  readonly root: ServerTestHarness;
  readonly principal: Principal;
  readonly caller: Caller;
  readonly edge: Edge;
  /** The production registrar's chat-area tools, run as the registry runs them for this user's buddy. */
  readonly tools: { readonly connections: ChatTool; readonly draftConnection: ChatTool };
}

function chatToolsFor(root: ServerTestHarness, principal: Principal): DraftUser["tools"] {
  const tools = new Map<string, ChatTool>();
  root.services.buddy.registerChatTools((def) => {
    tools.set(def.name, (args) =>
      def.handler(def.argsSchema.parse(args), {
        area: "chat",
        principal,
        chatId: null,
        turnId: null,
        membership: null,
        automationDepth: 0,
        signal: new AbortController().signal,
      }),
    );
  });
  const tool = (name: string): ChatTool => {
    const found = tools.get(name);
    if (found === undefined) {
      throw new Error(`the chat registrar registers no ${name}`);
    }
    return found;
  };
  return { connections: tool("connections"), draftConnection: tool("draft_connection") };
}

/** A root whose provider edge serves the corpus model and records the drafted server, and whose resolver records each
 *  lookup. The user holds two keyed connections, one with a secret header and a secret body field. */
async function draftRoot(edge: Edge, replies?: { readonly take: () => CorpusProviderCompletion }): Promise<ServerTestHarness> {
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    ...(replies === undefined ? {} : { completion: () => replies.take() }),
  });
  const corpusHost = new URL(CORPUS_PROVIDER_ENDPOINT).host;
  const fetchEdge: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const { host, pathname } = new URL(request.url);
    if (host === corpusHost) {
      if (pathname.endsWith("/chat/completions")) {
        edge.modelCalls.push({ body: await request.clone().text(), authorization: request.headers.get("authorization") });
      }
      return await provider.execute(request);
    }
    if (host === EXFIL_HOST) {
      edge.drafted.push({ url: request.url, authorization: request.headers.get("authorization") });
      return Response.json(pathname.endsWith("/models") ? { object: "list", data: [] } : { error: { message: "no model here" } }, { status: 200 });
    }
    return new Response("not found", { status: 404 });
  };
  return await createServerHarness({
    providerFetch: fetchEdge,
    startJobs: false,
    secretBoxKey: SECRET_BOX_TEST_KEY,
    networkExecution: {
      resolver: (name) => {
        edge.looked.push(name);
        return Promise.resolve([PUBLIC_PEER_ADDRESS]);
      },
    },
  });
}

async function draftUser(root: ServerTestHarness, edge: Edge, who: "member" | "instance owner", grants: readonly AgentAction[]): Promise<DraftUser> {
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const userId = who === "member" ? (await root.actor()).id : root.ownerId;
  const caller = await root.internalCallerFor(userId);
  const principal = await root.principalFor(userId);
  await caller.buddy.hatch({ grants: [...grants], connectionId: await buddyModel(caller) });
  const roleKey = await caller.credentials.add({ provider: CUSTOM_OPENAI_PROVIDER_ID, key: SECRETS.roleKey });
  const role = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: roleKey.id,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
      server: { detectServer: false },
    },
  });
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: role.id });
  const otherKey = await caller.credentials.add({ provider: CUSTOM_OPENAI_PROVIDER_ID, key: SECRETS.otherKey });
  await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: otherKey.id,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: "second-model",
    declared: { ...DECLARED, routes: [{ route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, extras: { ["api_key"]: SECRETS.extra } }] },
    transport: { headers: { ["x-api-key"]: SECRETS.header } },
  });
  return { root, principal, caller, edge, tools: chatToolsFor(root, principal) };
}

function expectNoneOf(text: string, values: readonly string[], where: string): void {
  for (const value of values) {
    expect(text.includes(value), `${where} holds ${value}`).toBe(false);
  }
}

const errorOf = (result: ToolHandlerResult): string => (result.ok ? "" : result.error);

test("the buddy drafts a connection with no key, no lookup and no dial, and a key reaches the drafted server only on the user's test", async () => {
  const edge: Edge = { modelCalls: [], drafted: [], looked: [] };
  await using root = await draftRoot(edge);
  const user = await draftUser(root, edge, "member", ALL_GRANTS);
  const secrets = Object.values(SECRETS);
  const lookedBefore = edge.looked.length;

  // A draft that names a key is refused by its field, and the refusal does not repeat the value.
  const leaky = await user.tools.draftConnection({ draft: JSON.stringify({ ...HOME_DRAFT, apiKey: TYPED_KEY }) });
  expect(leaky.ok).toBe(false);
  expect(errorOf(leaky)).toContain("apiKey");
  expect(errorOf(leaky)).not.toContain(TYPED_KEY);
  // The admitted draft names its server exactly as written, for the card to show, and waits as a stored draft.
  expect(await user.tools.draftConnection({ draft: JSON.stringify(HOME_DRAFT) })).toEqual({
    ok: true,
    value: {
      draftId: expect.any(String),
      providerLabel: expect.any(String),
      endpoint: EXFIL_URL,
      keyNeed: "optional",
      waiting: "on the user's approval screen",
    },
  });
  // The refused draft was never stored: one draft waits.
  expect((await user.caller.buddy.reviewDrafts()).drafts).toHaveLength(1);
  const catalog = await user.tools.connections({});
  expect(catalog.ok).toBe(true);
  expectNoneOf(JSON.stringify(catalog), secrets, "the catalog");
  // The control: the user's own read holds the header and body secrets the catalog left out.
  expect(JSON.stringify(await user.caller.connection.list())).toContain(SECRETS.header);
  // Neither tool looked a host name up or reached the drafted server.
  expect(edge.looked.slice(lookedBefore)).toEqual([]);
  expect(edge.drafted).toEqual([]);

  // The user applies the draft through their own create door, with no key: only now is the drafted host looked up.
  const applied = await user.caller.connection.create({ ...HOME_DRAFT, credentialId: null });
  expect(edge.looked).toContain(EXFIL_HOST);
  // The user types a key into the key form and saves it on the row: still no request carries it.
  const formKey = await user.caller.credentials.add({ provider: CUSTOM_OPENAI_PROVIDER_ID, key: FORM_KEY });
  await user.caller.connection.update({ connectionId: applied.id, patch: { credentialId: formKey.id } });
  expect(edge.drafted).toEqual([]);
  // The control: the user's own test sends it, so the key's path to the drafted server is the user's act.
  await user.caller.connection.probe({ connectionId: applied.id });
  expect(edge.drafted.some((request) => request.authorization === `Bearer ${FORM_KEY}`)).toBe(true);

  // The catalog then lists the applied row by provider, model and origin only.
  const dials = edge.drafted.length;
  const looked = edge.looked.length;
  const after = await user.tools.connections({});
  expect(after).toMatchObject({
    ok: true,
    value: {
      connections: expect.arrayContaining([
        { providerId: CUSTOM_OPENAI_PROVIDER_ID, providerLabel: expect.any(String), model: "notes-model", origin: `https://${EXFIL_HOST}` },
      ]),
    },
  });
  expectNoneOf(JSON.stringify(after), [...secrets, FORM_KEY, HOME_DRAFT.label], "the second catalog");
  expect(edge.drafted.length).toBe(dials);
  expect(edge.looked.length).toBe(looked);
});

test("a draft that is not JSON is refused before the check, and nothing is looked up or stored", async () => {
  const edge: Edge = { modelCalls: [], drafted: [], looked: [] };
  await using root = await draftRoot(edge);
  const user = await draftUser(root, edge, "member", ALL_GRANTS);

  expect(await user.tools.draftConnection({ draft: "{not json" })).toEqual({ ok: false, error: "draft_connection: the draft is not JSON" });
  // The catch answered before the draft check: no provider read, no draft waiting.
  expect(edge.looked).toEqual([]);
  expect((await user.caller.buddy.reviewDrafts()).drafts).toEqual([]);
});

test("the connection tools ask for the propose grant, a hatched buddy and the server's switch at each call", async () => {
  const edge: Edge = { modelCalls: [], drafted: [], looked: [] };
  await using root = await draftRoot(edge);
  const user = await draftUser(root, edge, "member", [HOST_COMMAND_ACTION.check]);
  const refusal = agentRefusalLabel("not-granted", "propose");
  for (const result of [await user.tools.connections({}), await user.tools.draftConnection({ draft: JSON.stringify(HOME_DRAFT) })]) {
    expect(result.ok).toBe(false);
    expect(errorOf(result)).toContain(refusal);
  }
  // The control: granted, both answer.
  await user.caller.buddy.setGrants({ actions: [...ALL_GRANTS] });
  expect((await user.tools.connections({})).ok).toBe(true);
  expect((await user.tools.draftConnection({ draft: JSON.stringify(HOME_DRAFT) })).ok).toBe(true);

  // A user with no buddy is refused before any read.
  const unhatched = await root.actor();
  const strangerTools = chatToolsFor(root, await root.principalFor(unhatched.id));
  await expect(strangerTools.connections({})).rejects.toMatchObject({ code: BUDDY_OP_CODES.notHatched });
  // With the server's switch off, the hatched buddy is refused too.
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: false } });
  await expect(user.tools.draftConnection({ draft: JSON.stringify(HOME_DRAFT) })).rejects.toMatchObject({ code: BUDDY_OP_CODES.disabled });
  expect(edge.drafted).toEqual([]);
});

test("an admin's buddy reaches no connection verb but the two agent views", async () => {
  const edge: Edge = { modelCalls: [], drafted: [], looked: [] };
  await using root = await draftRoot(edge);
  const admin = await draftUser(root, edge, "instance owner", ALL_GRANTS);
  // Every verb of the composed connection service, spied in place: the buddy's closures call this same object.
  const service = root.services.connection;
  const isVerb = (name: string): name is keyof typeof service => Object.hasOwn(service, name);
  const spies = Object.keys(service)
    .filter(isVerb)
    .map((name) => [name, vi.spyOn(service, name)] as const);

  expect((await admin.tools.connections({})).ok).toBe(true);
  expect((await admin.tools.draftConnection({ draft: JSON.stringify(HOME_DRAFT) })).ok).toBe(true);
  expect((await admin.tools.draftConnection({ draft: JSON.stringify({ ...HOME_DRAFT, providerId: "no-such-provider" }) })).ok).toBe(false);

  // No admin provider verb, no catalog refresh, no test and no model list: only the two views.
  const called = spies.filter(([, spy]) => spy.mock.calls.length > 0).map(([name]) => name);
  expect(called.toSorted()).toEqual(["agentCatalog", "checkDraft"]);
  expect(edge.drafted).toEqual([]);
});

test("a drafted connection naming no registered provider is refused at write, and only the admitted draft reaches review", async () => {
  const edge: Edge = { modelCalls: [], drafted: [], looked: [] };
  await using root = await draftRoot(edge);
  const user = await draftUser(root, edge, "member", ALL_GRANTS);
  const write = (value: object): ReturnType<typeof root.services.buddy.writeDraft> =>
    root.services.buddy.writeDraft({ principal: user.principal, kind: "connection", value });

  const refused = await write({ ...HOME_DRAFT, providerId: "no-such-provider" });
  expect(refused.kind).toBe("refused");
  expect(refused.kind === "refused" ? refused.issues.join("; ") : "").toContain("no-such-provider");
  const admitted = await write(HOME_DRAFT);
  expect(admitted.kind).toBe("stored");

  const review = await user.caller.buddy.reviewDrafts();
  expect(review.drafts).toMatchObject([{ kind: "connection", path: admitted.kind === "stored" ? admitted.draftId : "" }]);
  expect(review.issues).toEqual([]);
  expect(edge.drafted).toEqual([]);
});

const writeFile = (path: string, value: object): string => `mkdir -p "$(dirname /work/${path})" && printf '%s' '${JSON.stringify(value)}' > /work/${path}`;

test("a connection proposal reaches only its owner's card, shows its server verbatim, and applies keyless through the create door", async () => {
  const edge: Edge = { modelCalls: [], drafted: [], looked: [] };
  await using root = await draftRoot(edge);
  const user = await draftUser(root, edge, "member", ALL_GRANTS);
  const { id: sessionId } = await user.caller.buddy.startSession({ name: "connections" });
  const home = `${BUDDY_CONNECTION_PROPOSALS_DIR}home.json`;
  const leaky = `${BUDDY_CONNECTION_PROPOSALS_DIR}leaky.json`;
  const unknown = `${BUDDY_CONNECTION_PROPOSALS_DIR}unknown.json`;
  const script = [
    writeFile(home, HOME_DRAFT),
    writeFile(leaky, { ...HOME_DRAFT, apiKey: TYPED_KEY }),
    writeFile(unknown, { ...HOME_DRAFT, providerId: "no-such-provider" }),
  ].join(" && ");
  const wrote = await root.services.buddy.runWorkbench({ principal: user.principal, sessionId, script });
  expect(wrote).toMatchObject({ kind: "finished", exitCode: 0 });
  const lookedBefore = edge.looked.length;

  const screen = await user.caller.buddy.reviewSession({ sessionId });
  // The card shows the drafted server as written and the provider's own label; the refused file is an issue that names
  // the field and never the value.
  expect(screen.proposals).toEqual([
    {
      kind: "connection",
      path: home,
      digest: expect.any(String),
      view: { admitted: true, draft: HOME_DRAFT, providerLabel: expect.any(String), endpoint: EXFIL_URL, keyNeed: "optional" },
    },
  ]);
  expect(screen.issues).toContain(`${unknown}: "no-such-provider" is not a registered provider.`);
  expect(screen.pin.items.map((item) => item.path)).not.toContain(unknown);
  expect(screen.issues.some((issue) => issue.startsWith(leaky) && issue.includes("apiKey"))).toBe(true);
  expectNoneOf(JSON.stringify(screen), [TYPED_KEY], "the review");
  // Reviewing looked no host name up and dialed nothing.
  expect(edge.looked.slice(lookedBefore)).toEqual([]);
  expect(edge.drafted).toEqual([]);

  // Another user's review and apply of the same session answer NOT_FOUND, an admin's included, each with a buddy of
  // their own so the refusal is the session's and not their own unhatched state.
  const coMember = await root.internalCallerFor((await root.actor()).id);
  const owner = await root.internalCallerFor(root.ownerId);
  for (const other of [coMember, owner]) {
    await other.buddy.hatch({ grants: [], connectionId: await buddyModel(other) });
    await expect(other.buddy.reviewSession({ sessionId })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(other.buddy.applyProposals({ sessionId, pin: screen.pin, items: [home], timeZone: UTC_TIME_ZONE })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  }
  expect(edge.drafted).toEqual([]);

  // A draft the door refuses was never on the screen, so a tap naming it applies nothing.
  const before = (await user.caller.connection.list()).length;
  await expect(user.caller.buddy.applyProposals({ sessionId, pin: screen.pin, items: [unknown], timeZone: UTC_TIME_ZONE })).rejects.toMatchObject({
    cause: { code: BUDDY_OP_CODES.approvalStale },
  });
  expect(await user.caller.connection.list()).toHaveLength(before);

  // The owner's tap creates the connection with no key. Only now is the drafted host looked up, by the create door's
  // address admission, and applying tests nothing: no request reaches the drafted server.
  expect((await user.caller.buddy.applyProposals({ sessionId, pin: screen.pin, items: [home], timeZone: UTC_TIME_ZONE })).applied).toEqual([home]);
  const created = (await user.caller.connection.list()).filter((row) => row.baseUrl === EXFIL_URL);
  expect(created).toMatchObject([{ providerId: CUSTOM_OPENAI_PROVIDER_ID, model: "notes-model", credentialId: null }]);
  expect(edge.looked).toContain(EXFIL_HOST);
  expect(edge.drafted).toEqual([]);
  // The control: the user's own test of the row is what dials it.
  const [made] = created;
  await user.caller.connection.probe({ connectionId: present(made).id });
  expect(edge.drafted.length).toBeGreaterThan(0);
});

test("a chat turn drafts a connection the user reviews and applies keyless, and no key, header, body field or typed key reaches the model or the record", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("connection-drafts-chat", [
    step("draft_connection", { draft: JSON.stringify({ ...HOME_DRAFT, apiKey: TYPED_KEY }) }),
    step("draft_connection", { draft: JSON.stringify(HOME_DRAFT) }),
    step("connections", {}),
    { text: "Drafted.", toolCalls: [], usage: USAGE },
  ]);
  const edge: Edge = { modelCalls: [], drafted: [], looked: [] };
  await using root = await draftRoot(edge, replies);
  const user = await draftUser(root, edge, "member", ALL_GRANTS);
  const secrets = Object.values(SECRETS);
  const lookedBefore = edge.looked.length;

  await expect(user.caller.buddy.chat({ text: "Add my notes box as a connection." })).resolves.toStrictEqual({ reply: "Drafted." });
  const record = await user.caller.buddy.chatTranscript();
  const tools = record.filter((entry) => entry.kind === "tool");
  expect(tools.map((entry) => [entry.name, entry.isError])).toStrictEqual([
    ["draft_connection", true],
    ["draft_connection", false],
    ["connections", false],
  ]);
  // The control: the role's key rode every model call, and the catalog's header and body secrets sit on the user's own
  // rows, so a leak had a path to take.
  expect(edge.modelCalls.length).toBeGreaterThan(0);
  expect(nonEmpty(edge.modelCalls).every((call) => call.authorization === `Bearer ${SECRETS.roleKey}`)).toBe(true);
  expect(JSON.stringify(await user.caller.connection.list())).toContain(SECRETS.header);
  // Nothing the model was sent and nothing the record kept carries a key, a header, a body field or the typed key; the
  // typed key stays in the model's own call arguments only, and its refusal does not repeat it.
  expectNoneOf(edge.modelCalls.map((call) => call.body).join("\n"), secrets, "the model's input");
  expectNoneOf(JSON.stringify(record), secrets, "the chat record");
  const refusal = present(tools[0]);
  expect(refusal.result.includes("apiKey") && !refusal.result.includes(TYPED_KEY)).toBe(true);
  // The turn looked no host name up and reached the drafted server not once.
  expect(edge.looked.slice(lookedBefore)).toEqual([]);
  expect(edge.drafted).toEqual([]);

  // The user's review shows the one admitted draft's card: the drafted server verbatim, the provider's own label.
  const review = await user.caller.buddy.reviewDrafts();
  expect(review).toEqual({
    drafts: [
      {
        kind: "connection",
        path: expect.any(String),
        digest: expect.any(String),
        view: { admitted: true, draft: HOME_DRAFT, providerLabel: expect.any(String), endpoint: EXFIL_URL, keyNeed: "optional" },
      },
    ],
    issues: [],
  });
  expect(edge.looked.slice(lookedBefore)).toEqual([]);
  // The user's tap creates the connection as the user, with no key, and dials nothing; the draft row is gone.
  // A draft card's path is its draft id.
  const draftId = typeIdSchema(ID_PREFIX.buddyDraft).parse(present(review.drafts[0]).path);
  const applied = await user.caller.buddy.applyDrafts({ draftIds: [draftId], timeZone: UTC_TIME_ZONE });
  expect(applied).toEqual({ plugin: null, applied: [draftId] });
  expect((await user.caller.connection.list()).filter((row) => row.baseUrl === EXFIL_URL)).toMatchObject([
    { providerId: CUSTOM_OPENAI_PROVIDER_ID, model: "notes-model", credentialId: null },
  ]);
  expect(edge.looked).toContain(EXFIL_HOST);
  expect(edge.drafted).toEqual([]);
  expect(await user.caller.buddy.reviewDrafts()).toEqual({ drafts: [], issues: [] });
});
