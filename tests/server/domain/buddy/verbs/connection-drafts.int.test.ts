// @subject packages/server/src/domain/buddy/verbs/agent-tools.ts
// @subject packages/server/src/domain/connection/verbs/agent-views.ts
// The buddy's connection tools through the composed root, with the model scripted at its HTTP edge and every other
// server recorded there. The buddy reads a non-secret catalog and checks drafts it wrote, and it never reaches a key,
// a host-name lookup, a connection test or a model list. A draft's base URL reaches the network only once the user
// applies it, a key only once the user types it, and a test only when the user asks for one.
import { spawn } from "node:child_process";
import type { Principal } from "@orb/contracts/identity";
import { agentRefusalLabel } from "@orb/contracts/identity";
import { BUDDY_TASK, connectionDraftSchema } from "@orb/contracts/inference";
import type { BuddyBranchId } from "@orb/kit/ids";
import { finiteReplies, PUBLIC_PEER_ADDRESS, present } from "@orb/testkit/iso";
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
import { z } from "zod";
import { builtResult, runBuild } from "./build-run.ts";

type CorpusProviderCompletion = NonNullable<ReturnType<NonNullable<Parameters<typeof createCorpusProviderExecution>[0]["completion"]>>>;

const USAGE = { promptTokens: 100, completionTokens: 10 };
const draftArgsSchema = z.object({ draft: z.string() });
const step = (name: string, args: Record<string, unknown>): CorpusProviderCompletion => ({
  text: "",
  toolCalls: [{ name, argumentsJson: JSON.stringify(args) }],
  usage: USAGE,
});
const done = (text: string): CorpusProviderCompletion => ({ text, toolCalls: [], usage: USAGE });

// A host name that spells data the buddy read: a lookup of it would hand that data to the name's nameserver.
const EXFIL_HOST = "user-notes-4d7a9e.exfil.example";
const EXFIL_URL = `https://${EXFIL_HOST}/v1`;
const SECRETS = {
  buddyKey: "sk-buddy-role-canary-5e1d",
  otherKey: "sk-other-provider-canary-a20b",
  header: "hdr-canary-77c4",
  extra: "extra-canary-0b93",
} as const;
const FORM_KEY = "key-typed-in-the-key-form-9f6a";
const DECLARED = { kind: "generation", features: { detectServer: false } } as const;

interface Edge {
  /** Every chat request body the buddy's model was sent, and the authorization each one carried. */
  readonly modelCalls: { readonly body: string; readonly authorization: string | null }[];
  /** Every request that reached the drafted server. */
  readonly drafted: { readonly url: string; readonly authorization: string | null }[];
  /** Every host name the server looked up. */
  readonly looked: string[];
}

interface DraftBuddy {
  readonly root: ServerTestHarness;
  readonly principal: Principal;
  readonly caller: Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;
  readonly sessionId: BuddyBranchId;
  readonly edge: Edge;
}

/** A hatched buddy whose role runs on a keyed connection, beside a second keyed connection with a header and a body
 *  field, both its user's. */
async function draftBuddy(
  replies: { readonly take: () => CorpusProviderCompletion },
  grants: Parameters<ServerTestHarness["services"]["buddy"]["setGrants"]>[0]["actions"],
  who: "member" | "instance owner" = "member",
): Promise<DraftBuddy & AsyncDisposable> {
  const edge: Edge = { modelCalls: [], drafted: [], looked: [] };
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  const corpusHost = new URL(CORPUS_PROVIDER_ENDPOINT).host;
  const fetchEdge: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const { host, pathname } = new URL(request.url);
    const authorization = request.headers.get("authorization");
    if (host === corpusHost) {
      if (pathname.endsWith("/chat/completions")) {
        edge.modelCalls.push({ body: await request.clone().text(), authorization });
      }
      return await provider.execute(request);
    }
    if (host === EXFIL_HOST) {
      edge.drafted.push({ url: request.url, authorization });
      return Response.json(pathname.endsWith("/models") ? { object: "list", data: [] } : { error: { message: "no model here" } }, { status: 200 });
    }
    return new Response("not found", { status: 404 });
  };
  await using construction = new AsyncDisposableStack();
  const root = construction.use(
    await createServerHarness({
      pluginSpawn: spawn,
      providerFetch: fetchEdge,
      startJobs: false,
      secretBoxKey: SECRET_BOX_TEST_KEY,
      networkExecution: {
        resolver: (name) => {
          edge.looked.push(name);
          return Promise.resolve([PUBLIC_PEER_ADDRESS]);
        },
      },
    }),
  );
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const userId = who === "member" ? (await root.actor()).id : root.ownerId;
  const caller = await root.internalCallerFor(userId);
  const principal = await root.principalFor(userId);
  await caller.buddy.hatch();
  await caller.buddy.setGrants({ actions: grants });
  const buddyKey = await caller.credentials.add({ provider: "custom-openai", key: SECRETS.buddyKey });
  const role = await caller.connection.create({
    providerId: "custom-openai",
    credentialId: buddyKey.id,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
      features: { detectServer: false },
    },
  });
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: role.id });
  const otherKey = await caller.credentials.add({ provider: "custom-openai", key: SECRETS.otherKey });
  await caller.connection.create({
    providerId: "custom-openai",
    credentialId: otherKey.id,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: "second-model",
    declared: DECLARED,
    transport: { headers: { ["x-api-key"]: SECRETS.header } },
    extras: { ["api_key"]: SECRETS.extra },
  });
  const sessionId = (await caller.buddy.startSession({ name: "drafts" })).id;
  const stack = construction.move();
  return { root, principal, caller, sessionId, edge, [Symbol.asyncDispose]: () => stack.disposeAsync() };
}

function expectNoneOf(text: string, values: readonly string[], where: string): void {
  for (const value of values) {
    expect(text, `${where} holds ${value}`).not.toContain(value);
  }
}

const HOME_DRAFT = { label: "Notes box", providerId: "custom-openai", baseUrl: EXFIL_URL, model: "notes-model", declared: DECLARED };
const draftStep = (draft: Record<string, unknown>): CorpusProviderCompletion => step("draft_connection", { draft: JSON.stringify(draft) });

test("the buddy drafts a connection with no key, no lookup and no dial, and a key reaches the drafted server only on the user's test", {
  tags: ["slow"],
  timeout: 180_000,
}, async () => {
  using replies = finiteReplies("connection-drafts", [
    draftStep({ ...HOME_DRAFT, apiKey: "sk-the-buddy-typed-this" }),
    draftStep(HOME_DRAFT),
    step("connections", {}),
    step("bash", { script: "git status; ls /sdk > /dev/null" }),
    done("Drafted."),
    step("connections", {}),
    done("Listed."),
  ]);
  await using buddy = await draftBuddy(replies, ["workspace-write", "build", "test-run", "propose"]);
  const { root, principal, caller, sessionId, edge } = buddy;
  const secrets = Object.values(SECRETS);
  const lookedBefore = edge.looked.length;

  const first = await runBuild(root, principal, { sessionId, text: "Add my notes box as a connection." });
  builtResult(first);
  const transcript = await caller.buddy.transcript({ sessionId });
  const tools = transcript.filter((entry) => entry.kind === "tool");
  expect(tools.map((entry) => [entry.name, entry.isError])).toEqual([
    ["draft_connection", true],
    ["draft_connection", false],
    ["connections", false],
    ["bash", false],
  ]);
  // The draft that named a key is refused by its field, and the refusal does not repeat the value.
  expect(present(tools[0]).result).toContain("apiKey");
  expect(present(tools[0]).result).not.toContain("sk-the-buddy-typed-this");
  // The admitted draft names its server exactly as written, for the card to show.
  expect(JSON.parse(present(tools[1]).result)).toEqual({ providerLabel: expect.any(String), endpoint: EXFIL_URL, keyNeed: "optional" });

  // The buddy's whole build looked no host name up and reached the drafted server not once.
  expect(edge.looked.slice(lookedBefore)).toEqual([]);
  expect(edge.drafted).toEqual([]);
  // The control: the role's key was live on every model call, so a leak had a path to take.
  expect(edge.modelCalls.length).toBeGreaterThan(0);
  expect(edge.modelCalls.every((call) => call.authorization === `Bearer ${SECRETS.buddyKey}`)).toBe(true);
  // Nothing the model was sent, nothing the record kept and nothing the build row holds carries a secret.
  expectNoneOf(edge.modelCalls.map((call) => call.body).join("\n"), secrets, "the model's input");
  expectNoneOf(JSON.stringify(transcript), secrets, "the transcript");
  expectNoneOf(JSON.stringify(first), secrets, "the build row");

  // The user applies the admitted draft, as the buddy sent it, through their own create door with no key: the drafted
  // server is looked up and dialed only now, and keyless.
  const sent = draftArgsSchema.parse(JSON.parse(present(tools[1]).arguments));
  const draft = connectionDraftSchema.parse(JSON.parse(sent.draft));
  const applied = await caller.connection.create({ ...draft, credentialId: null });
  expect(edge.looked).toContain(EXFIL_HOST);
  expect(edge.drafted.every((request) => request.authorization === null)).toBe(true);

  // The user types a key into the key form and saves it on the row: still no request carries it.
  const formKey = await caller.credentials.add({ provider: "custom-openai", key: FORM_KEY });
  await caller.connection.update({ connectionId: applied.id, patch: { credentialId: formKey.id } });
  expect(edge.drafted.some((request) => request.authorization?.includes(FORM_KEY) === true)).toBe(false);
  // The control: the user's own test sends it, so the key's path to the drafted server is the user's act.
  await caller.connection.probe({ connectionId: applied.id });
  expect(edge.drafted.some((request) => request.authorization === `Bearer ${FORM_KEY}`)).toBe(true);

  // A later build reads the applied row, and neither the typed key nor the test's answer reaches it.
  const dialsBefore = edge.drafted.length;
  const modelCallsBefore = edge.modelCalls.length;
  const lookedAfterApply = edge.looked.length;
  builtResult(await runBuild(root, principal, { sessionId, text: "What do I have now?" }));
  const listed = (await caller.buddy.transcript({ sessionId })).filter((entry) => entry.kind === "tool").at(-1);
  const catalog: unknown = JSON.parse(present(listed).result);
  expect(catalog).toMatchObject({
    connections: expect.arrayContaining([
      { providerId: "custom-openai", providerLabel: expect.any(String), model: "notes-model", origin: `https://${EXFIL_HOST}` },
    ]),
  });
  expectNoneOf(present(listed).result, [...secrets, FORM_KEY, "Notes box"], "the second catalog");
  expectNoneOf(
    edge.modelCalls
      .slice(modelCallsBefore)
      .map((call) => call.body)
      .join("\n"),
    [...secrets, FORM_KEY],
    "the second build's model input",
  );
  expect(edge.drafted.length).toBe(dialsBefore);
  expect(edge.looked.slice(lookedAfterApply)).toEqual([]);
});

test("the connection tools ask for the propose grant at each call", { tags: ["slow"], timeout: 120_000 }, async () => {
  using replies = finiteReplies("connection-drafts-grant", [step("connections", {}), draftStep(HOME_DRAFT), done("Stopped.")]);
  await using buddy = await draftBuddy(replies, ["workspace-write", "build", "test-run"]);
  builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "List my connections." }));
  const tools = (await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId })).filter((entry) => entry.kind === "tool");
  const refusal = agentRefusalLabel("not-granted", "propose");
  expect(tools.map((entry) => [entry.name, entry.isError, entry.result.includes(refusal)])).toEqual([
    ["connections", true, true],
    ["draft_connection", true, true],
  ]);
  expect(buddy.edge.drafted).toEqual([]);
});

test("an admin's buddy reaches no connection verb but the two agent views, through every tool and host command", {
  tags: ["slow"],
  timeout: 180_000,
}, async () => {
  using replies = finiteReplies("connection-drafts-admin", [
    step("connections", {}),
    draftStep(HOME_DRAFT),
    // check, build and run each fail on a workspace with no plugin, so the third failed check ends the build here.
    step("bash", { script: "check; build; run; logs plugin notes; git log; ls /sdk /skills /examples > /dev/null" }),
  ]);
  await using buddy = await draftBuddy(replies, ["workspace-write", "build", "test-run", "propose"], "instance owner");
  // Every verb of the composed connection service, spied in place: the buddy's closures call this same object.
  const service = buddy.root.services.connection;
  const spies = (Object.keys(service) as (keyof typeof service)[]).map((name) => [name, vi.spyOn(service, name)] as const);
  builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Show me what you can reach." }));
  const tools = (await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId })).filter((entry) => entry.kind === "tool");
  expect(tools.map((entry) => [entry.name, entry.isError])).toEqual([
    ["connections", false],
    ["draft_connection", false],
    ["bash", false],
  ]);
  // The build's own model resolution, and the two views; no admin row verb, no catalog refresh, no test or model list.
  const called = spies.filter(([, spy]) => spy.mock.calls.length > 0).map(([name]) => name);
  expect(called.toSorted()).toEqual(["agentCatalog", "checkDraft", "resolve"]);
  expect(buddy.edge.drafted).toEqual([]);
});
