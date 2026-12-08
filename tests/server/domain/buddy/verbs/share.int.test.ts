// @subject packages/server/src/entry/http/plugin-bundle.ts
// @subject packages/server/src/domain/plugin/verbs/bundle-files.ts
// Sharing a buddy-made plugin through the house distribution (D147, D280), over real sign-ins and the real HTTP
// door, with the model scripted at its HTTP edge. Once installed, a buddy-made plugin is an ordinary install: its
// owner downloads the stored install unit through the one share door a hand install uses, and another user's install
// card and the admin's distribution take it unchanged. It carries the bundle alone, and every other caller gets one
// leak-free not found.

import { spawn } from "node:child_process";
import { AUTH_MODE_KEY } from "@orb/contracts/identity";
import { BUDDY_TASK, CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import type { PluginManifest } from "@orb/contracts/plugin";
import { PLUGIN_BUNDLE_ROUTE, PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import { HTTP_STATUS } from "@orb/kit/http-status";
import type { BuddyBranchId, PluginId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { finiteReplies, PUBLIC_PEER_ADDRESS, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { signInWithPassword } from "@orb/testkit/node/auth";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  extractZip,
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import { buddyModel } from "../buddy-model.ts";
import { runBuild } from "./build-run.ts";

type CorpusProviderCompletion = NonNullable<ReturnType<NonNullable<Parameters<typeof createCorpusProviderExecution>[0]["completion"]>>>;
type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;
type Principal = Awaited<ReturnType<ServerTestHarness["principalFor"]>>;

const SLOW = { tags: ["slow" as const], timeout: 180_000 };
const USAGE = { promptTokens: 100, completionTokens: 10 };
const SLUG = "weather-note";
const MAIN = "// weather\n";
const PASSWORD = "buddy-share-password";

const step = (calls: readonly { readonly name: string; readonly args: Record<string, unknown> }[], text = ""): CorpusProviderCompletion => ({
  text,
  toolCalls: calls.map((call) => ({ name: call.name, argumentsJson: JSON.stringify(call.args) })),
  usage: USAGE,
});
const bash = (script: string): CorpusProviderCompletion => step([{ name: "bash", args: { script } }]);
const writeFile = (path: string, content: string): CorpusProviderCompletion => step([{ name: "write", args: { path, content } }]);
const done = (text: string): CorpusProviderCompletion => step([], text);

function manifest(version: string, extra: Partial<PluginManifest> = {}): string {
  return JSON.stringify(
    pluginManifestSchema.parse({
      id: SLUG,
      name: "Weather note",
      version,
      hostVersion: PLUGIN_HOST_VERSIONS[0],
      entry: PLUGIN_MAIN_ENTRY,
      description: "Shows the weather.",
      capabilities: [],
      ...extra,
    }),
  );
}

const plainPlugin = (): CorpusProviderCompletion[] => [
  writeFile(PLUGIN_MANIFEST_ENTRY, manifest("1.0.0")),
  writeFile(PLUGIN_MAIN_ENTRY, MAIN),
  done("Made it."),
];

interface Person {
  readonly principal: Principal;
  readonly caller: Caller;
  readonly headers: Record<string, string>;
}

interface Builder extends Person {
  readonly sessionId: BuddyBranchId;
}

interface ShareRoot extends AsyncDisposable {
  readonly root: ServerTestHarness;
  readonly owner: Person;
  /** A signed-in account; with `hatch`, a buddy that may build, on a connection, with one session. */
  readonly person: (spec?: { readonly role?: "admin" }) => Promise<Person>;
  readonly builder: (person?: Person) => Promise<Builder>;
}

async function shareRoot(replies: { readonly take: () => CorpusProviderCompletion }): Promise<ShareRoot> {
  await using construction = new AsyncDisposableStack();
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  const root = construction.use(
    await createServerHarness({
      pluginSpawn: spawn,
      providerFetch: async (input, init) => await provider.execute(new Request(input, init)),
      startJobs: false,
      secretBoxKey: SECRET_BOX_TEST_KEY,
      networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
      env: { [AUTH_MODE_KEY]: "local" },
    }),
  );
  const signedIn = async (principal: Principal): Promise<Person> => ({
    principal,
    headers: { cookie: await signInWithPassword(root, principal.handle, PASSWORD) },
    caller: await root.internalCallerFor(principal.userId),
  });
  const ownerPrincipal = await root.principalFor(root.ownerId);
  await root.services.admin.resetPassword({ principal: ownerPrincipal, userId: ownerPrincipal.userId, password: PASSWORD });
  const owner = await signedIn(ownerPrincipal);
  // A multi-user box dials the scripted loopback provider only once the owner admits it.
  await owner.caller.settings.updateAppSettings({
    partial: { buddyEnabled: true, privateEndpointAllowlist: [new URL(CORPUS_PROVIDER_ENDPOINT).host] },
  });
  const person = async (spec: { readonly role?: "admin" } = {}): Promise<Person> =>
    await signedIn(await root.principalFor((await root.actor({ ...spec, password: PASSWORD })).id));
  const builder = async (who?: Person): Promise<Builder> => {
    const someone = who ?? (await person());
    await someone.caller.buddy.hatch({ grants: ["workspace-write", "build", "test-run"], connectionId: await buddyModel(someone.caller) });
    const connection = await root.services.connection.create({
      principal: someone.principal,
      providerId: CUSTOM_OPENAI_PROVIDER_ID,
      credentialId: null,
      baseUrl: CORPUS_PROVIDER_ENDPOINT,
      model: CORPUS_TEXT_MODEL,
      allowBackground: true,
      declared: {
        kind: "generation",
        generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
        server: { detectServer: false },
      },
    });
    await someone.caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id });
    return { ...someone, sessionId: (await someone.caller.buddy.startSession({ name: "build" })).id };
  };
  const stack = construction.move();
  return { root, owner, person, builder, [Symbol.asyncDispose]: () => stack.disposeAsync() };
}

/** Build the session, then approve and install what it made, as the user does on the approval screen. */
async function buildAndApprove(share: ShareRoot, user: Builder, text: string): Promise<PluginId> {
  await runBuild(share.root, user.principal, { sessionId: user.sessionId, text });
  const { pin } = present((await user.caller.buddy.reviewSession({ sessionId: user.sessionId })).plugin);
  return (await user.caller.buddy.installSession({ sessionId: user.sessionId, pin, enable: false })).id;
}

const pluginRoute = (pluginId: PluginId): string => `${PLUGIN_BUNDLE_ROUTE}/${pluginId}`;

async function download(root: ServerTestHarness, path: string, who: Person): Promise<Response> {
  // A cross-site origin on the request: the answer must not invite it back.
  return await root.http.request(path, { headers: { ...who.headers, origin: "https://elsewhere.example" } });
}

async function zipBytes(root: ServerTestHarness, path: string, who: Person): Promise<Uint8Array> {
  const response = await download(root, path, who);
  expect(response.status, path).toBe(200);
  return new Uint8Array(await response.arrayBuffer());
}

async function zipTexts(bytes: Uint8Array): Promise<Record<string, string>> {
  const staged = await extractZip(bytes);
  try {
    const texts: Record<string, string> = {};
    for (const entry of staged.entries) {
      texts[entry.path] = new TextDecoder().decode(await entry.read());
    }
    return texts;
  } finally {
    await staged.dispose();
  }
}

async function refused(root: ServerTestHarness, path: string, who: Person): Promise<{ readonly status: number; readonly body: string }> {
  const response = await download(root, path, who);
  return { status: response.status, body: await response.text() };
}

const base64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64");

// The headers the share route itself sets; the app adds per-response ones (a request id, a timing) to every answer.
const SHARE_HEADERS = ["content-type", "content-length", "x-content-type-options", "cache-control", "content-disposition"] as const;
const shareHeaders = (response: Response): Record<string, string | null> => Object.fromEntries(SHARE_HEADERS.map((name) => [name, response.headers.get(name)]));

test("a buddy-made install and a hand install of its file share through one path, and the distribution takes it", SLOW, async () => {
  using replies = finiteReplies("share", plainPlugin());
  await using share = await shareRoot(replies);
  const { root, owner } = share;
  const user = await share.builder();
  const buddyMade = await buildAndApprove(share, user, "Make me a weather note.");

  const response = await download(root, pluginRoute(buddyMade), user);
  expect(response.status).toBe(200);
  const headers = shareHeaders(response);
  expect(headers).toStrictEqual({
    "content-type": "application/octet-stream",
    "content-length": expect.stringMatching(/^[1-9]\d*$/u),
    "x-content-type-options": "nosniff",
    "cache-control": "private, no-store",
    "content-disposition": `attachment; filename="${SLUG}-1.0.0.zip"`,
  });
  expect(response.headers.get("access-control-allow-origin")).toBeNull();
  const shared = new Uint8Array(await response.arrayBuffer());
  expect(await zipTexts(shared)).toStrictEqual({ [PLUGIN_MANIFEST_ENTRY]: manifest("1.0.0"), [PLUGIN_MAIN_ENTRY]: MAIN });
  expect(await zipBytes(root, pluginRoute(buddyMade), user)).toStrictEqual(shared);

  // Another member installs the file through the install card's door. Their hand install shares the same way.
  const friend = await share.person();
  const handMade = (await friend.caller.plugin.install({ bundleBase64: base64(shared), grant: [] })).id;
  const handResponse = await download(root, pluginRoute(handMade), friend);
  expect(handResponse.status).toBe(200);
  expect(shareHeaders(handResponse)).toStrictEqual(headers);
  expect(new Uint8Array(await handResponse.arrayBuffer())).toStrictEqual(shared);
  expect(await refused(root, pluginRoute(handMade), user)).toStrictEqual({ status: HTTP_STATUS.notFound, body: "" });
  expect(await refused(root, pluginRoute(buddyMade), friend)).toStrictEqual({ status: HTTP_STATUS.notFound, body: "" });

  // The admin distributes the file to every account; a distributed copy is its recipient's own row to share.
  const recipient = await share.person();
  const fanout = await owner.caller.plugin.installForAllUsers({ bundleBase64: base64(shared) });
  expect(fanout).toMatchObject({ slug: SLUG, version: "1.0.0" });
  expect(fanout.skipped).toEqual(
    expect.arrayContaining([
      { userHandle: user.principal.handle, reason: "already-installed" },
      { userHandle: friend.principal.handle, reason: "already-installed" },
    ]),
  );
  const [copy] = await recipient.caller.plugin.list();
  expect(copy).toMatchObject({ slug: SLUG, status: "disabled" });
  if (copy === undefined) {
    throw new Error("the distribution landed no copy for the recipient");
  }
  expect(await zipBytes(root, pluginRoute(copy.id), recipient)).toStrictEqual(shared);
  expect(await refused(root, pluginRoute(copy.id), user)).toStrictEqual({ status: HTTP_STATUS.notFound, body: "" });
});

test("a shared buddy-made plugin carries the bundle and nothing of the session it came from", SLOW, async () => {
  const canary = {
    message: "CANARY-USER-MESSAGE-7f3a",
    reply: "CANARY-BUDDY-REPLY-19c2",
    log: "CANARY-BUILD-LOG-5d0e",
    notes: "CANARY-WORKSPACE-NOTES-a81b",
    source: "CANARY-SOURCE-FILE-3e6f",
    history: "CANARY-EARLIER-SNAPSHOT-c4d9",
  };
  using replies = finiteReplies("leak", [
    bash(`echo ${canary.log}`),
    writeFile("notes.md", `${canary.notes}\n`),
    writeFile("src/draft.ts", `export const draft = "${canary.source}";\n`),
    writeFile(PLUGIN_MAIN_ENTRY, `// ${canary.history}\n`),
    writeFile(PLUGIN_MANIFEST_ENTRY, manifest("1.0.0")),
    writeFile(PLUGIN_MAIN_ENTRY, MAIN),
    done(`Done. ${canary.reply}`),
  ]);
  await using share = await shareRoot(replies);
  const user = await share.builder();
  await runBuild(share.root, user.principal, { sessionId: user.sessionId, text: `Make it. ${canary.message}` });

  // Each canary is in the session: the transcript, the head's files and the build's output.
  const transcript = JSON.stringify(await user.caller.buddy.transcript({ sessionId: user.sessionId }));
  for (const text of [canary.message, canary.reply, canary.log, canary.history]) {
    expect(transcript).toContain(text);
  }
  const screen = present((await user.caller.buddy.reviewSession({ sessionId: user.sessionId })).plugin);
  expect(screen.files.map((file) => file.path)).toEqual(expect.arrayContaining(["notes.md", "src/draft.ts"]));
  const installed = await user.caller.buddy.installSession({ sessionId: user.sessionId, pin: screen.pin, enable: false });

  const shared = await zipBytes(share.root, pluginRoute(installed.id), user);
  const texts = await zipTexts(shared);
  expect(Object.keys(texts).toSorted()).toStrictEqual([PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY]);
  const everything = `${new TextDecoder("latin1").decode(shared)}${Object.values(texts).join("")}`;
  for (const text of Object.values(canary)) {
    expect(everything).not.toContain(text);
  }
});

test("the share is the install: a buddy change after it and a deleted session leave the shared bytes as installed", SLOW, async () => {
  using replies = finiteReplies("follow", [...plainPlugin(), bash("printf '// later\\n' >> main.js"), done("Tweaked it.")]);
  await using share = await shareRoot(replies);
  const { root } = share;
  const user = await share.builder();
  const installedId = await buildAndApprove(share, user, "Make it.");
  const installed = await zipBytes(root, pluginRoute(installedId), user);

  await runBuild(root, user.principal, { sessionId: user.sessionId, text: "Tweak it." });
  expect(present((await user.caller.buddy.reviewSession({ sessionId: user.sessionId })).plugin).files).toMatchObject([
    { path: PLUGIN_MAIN_ENTRY, after: `${MAIN}// later\n` },
  ]);
  const afterTweak = await zipBytes(root, pluginRoute(installedId), user);
  expect(afterTweak).toStrictEqual(installed);
  expect((await zipTexts(afterTweak))[PLUGIN_MAIN_ENTRY]).toBe(MAIN);

  await user.caller.buddy.deleteSession({ sessionId: user.sessionId });
  expect(await zipBytes(root, pluginRoute(installedId), user)).toStrictEqual(installed);
});

test("the share door answers the owner, an admin, another member, an unknown id and a malformed id with one empty not found", SLOW, async () => {
  using replies = finiteReplies("private", plainPlugin());
  await using share = await shareRoot(replies);
  const { root, owner } = share;
  const user = await share.builder();
  const installedId = await buildAndApprove(share, user, "Make it.");
  const admin = await share.person({ role: "admin" });
  const member = await share.person();

  const paths = [
    pluginRoute(installedId),
    pluginRoute(root.idSource.typeId(ID_PREFIX.plugin)),
    // A string that is no plugin id answers the same as a foreign id.
    `${PLUGIN_BUNDLE_ROUTE}/not-an-id`,
  ];
  for (const [label, other] of Object.entries({ owner, admin, member })) {
    for (const path of paths) {
      expect({ label, path, ...(await refused(root, path, other)) }).toStrictEqual({ label, path, status: HTTP_STATUS.notFound, body: "" });
    }
  }
  expect((await root.http.request(pluginRoute(installedId))).status).toBe(401);
  expect((await zipTexts(await zipBytes(root, pluginRoute(installedId), user)))[PLUGIN_MAIN_ENTRY]).toBe(MAIN);
});
