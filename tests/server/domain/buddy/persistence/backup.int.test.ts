// A user's backup carries their buddy, and a restore brings it back for the same user only (D362): the grants and context
// size in the main database, and every session's snapshots, files, builds, build logs and loop record in the buddy
// database. A part names its maker by id and by login identity, so the same person's backup restores on a rebuilt box
// where the account id is new. Restore is refused by name for an account that signs in as someone else, follows the
// instance switch, writes nothing for a part that is damaged or names another account's rows, and leaves rows the
// orphan sweep keeps. Storage-subject suite:
// the backup's subject is the rows it writes, which no production read shows whole (the agent row, the grants, the
// build logs and the agent id every buddy row carries).
// @subject packages/server/src/domain/buddy/verbs/portability.ts
// @subject packages/server/src/domain/buddy/persistence/portability.ts
// @subject packages/server/src/domain/buddy/substrate/portability.ts
// @subject packages/server/src/primitives/serde/buddy/index.ts
// @subject packages/server/src/domain/sessions/verbs/login-identity.ts
// @subject packages/server/src/domain/sessions/substrate/login-identity.ts
import { spawn } from "node:child_process";
import { BUDDY_PET_DEFAULT, BUDDY_TEMPERAMENT_DEFAULT } from "@orb/contracts/buddy";
import type { AgentAction } from "@orb/contracts/identity";
import {
  AUTH_FALLBACK_KEY,
  AUTH_MODE_KEY,
  CSRF_HEADER,
  DEFAULT_USER_HANDLE_KEY,
  externalIdSchema,
  handleSchema,
  OWNER_HANDLES_KEY,
} from "@orb/contracts/identity";
import { stExportReportSchema, stProfileExportPath } from "@orb/contracts/import";
import { BUDDY_TASK } from "@orb/contracts/inference";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import { PORTABLE_DIRECTORIES } from "@orb/contracts/portability";
import type { LoginIdentity } from "@orb/contracts/session";
import { loginIdentitySchema } from "@orb/contracts/session";
import type { BuddyDb } from "@orb/db";
import { agentGrants, buddySettings, users } from "@orb/db";
import { buddyBlobs, buddyBranches, buddyBuildLogs, buddyBuilds, buddyLoopEntries, buddySnapshotFiles, buddySnapshots } from "@orb/db/buddy-schema";
import type { BuddyBranchId, ExternalId, Handle, UserId } from "@orb/kit/ids";
import { brandedId, ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import type { SeededIds } from "@orb/testkit/iso";
import { createSeededIds, FIXTURE_ID_CURSOR, finiteReplies, PUBLIC_PEER_ADDRESS, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { AuthModeRoot } from "@orb/testkit/node/auth";
import { createAuthModeRoot } from "@orb/testkit/node/auth";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  exportLibrary,
  extractZip,
  freshBuddyDb,
  readLibraryExport,
  restoreBundle,
  SECRET_BOX_TEST_KEY,
  SIGNED_IN_ROUTE,
} from "@orb/testkit/node/composed";
import { failOnExportNote } from "@orb/testkit/node/helpers";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";
import { BUDDY_SESSION_NAME_MAX } from "#server/domain/buddy/index.ts";
import { builtResult, runBuild } from "../verbs/build-run.ts";

type CorpusProviderCompletion = NonNullable<ReturnType<NonNullable<Parameters<typeof createCorpusProviderExecution>[0]["completion"]>>>;
type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;
type ActorSpec = NonNullable<Parameters<ServerTestHarness["actor"]>[0]>;

const SLOW = { tags: ["slow" as const], timeout: 180_000 };
const USAGE = { promptTokens: 100, completionTokens: 10 };
const GRANTS = ["workspace-write", "build", "test-run"] as const satisfies readonly AgentAction[];
const CONTEXT_TOKENS = 4096;
const LOOPBACK = "127.0.0.1";
// SHA-256 of "a": the one blob the hand-made parts carry, so a part's hash is a fact and not a call to the code under test.
const HASH_OF_A = "ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb";
// The version every part had before parts recorded their maker's login identity: a file users may still hold.
const PRE_IDENTITY_VERSION = 1;
const AGENT_FILE = "agent.json";
// An identity provider no box in this suite signs anyone in through.
const OTHER_ISSUER = "https://other-idp.example/";

const subject = (text: string): ExternalId => externalIdSchema.parse(text);
const handle = (text: string): Handle => handleSchema.parse(text);

const step = (calls: readonly { readonly name: string; readonly args: Record<string, unknown> }[], text = ""): CorpusProviderCompletion => ({
  text,
  toolCalls: calls.map((call) => ({ name: call.name, argumentsJson: JSON.stringify(call.args) })),
  usage: USAGE,
});
const bash = (script: string): CorpusProviderCompletion => step([{ name: "bash", args: { script } }]);
const writeFile = (path: string, content: string): CorpusProviderCompletion => step([{ name: "write", args: { path, content } }]);
const done = (text: string): CorpusProviderCompletion => step([], text);

const manifest = (): string =>
  JSON.stringify(
    pluginManifestSchema.parse({
      id: "weather-note",
      name: "Weather note",
      version: "1.0.0",
      hostVersion: PLUGIN_HOST_VERSIONS[0],
      entry: PLUGIN_MAIN_ENTRY,
      description: "Shows the weather.",
      capabilities: [],
    }),
  );

interface Replies {
  readonly take: () => CorpusProviderCompletion;
}

interface Box extends AsyncDisposable {
  readonly root: ServerTestHarness;
  readonly caller: Caller;
}

/** A local box whose loopback requests act as its owner, over `buddyDb` and a scripted model, with the buddy switched on.
 *  `ownerHandle` names the owner's account; without it the owner holds the default handle every such box gives it. */
async function box(buddyDb: BuddyDb, options: { readonly replies?: Replies; readonly ids?: SeededIds; readonly ownerHandle?: Handle } = {}): Promise<Box> {
  await using construction = new AsyncDisposableStack();
  const { replies, ids, ownerHandle } = options;
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => {
      if (replies === undefined) {
        throw new Error("the case scripted no model reply");
      }
      return replies.take();
    },
  });
  const root = construction.use(
    await createServerHarness({
      buddyDb,
      ...(ids === undefined ? {} : { ids }),
      ...(ownerHandle === undefined ? {} : { rolePolicyConfig: { [OWNER_HANDLES_KEY]: ownerHandle, [DEFAULT_USER_HANDLE_KEY]: ownerHandle } }),
      physicalPeer: () => LOOPBACK,
      startJobs: false,
      env: { [AUTH_MODE_KEY]: "single-user", [AUTH_FALLBACK_KEY]: "owner" },
      pluginSpawn: spawn,
      providerFetch: provider.execute,
      secretBoxKey: SECRET_BOX_TEST_KEY,
      networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
    }),
  );
  const response = await root.http.request(SIGNED_IN_ROUTE, { headers: { [CSRF_HEADER]: "1" } });
  expect(response.status).toBe(200);
  await root.settleBackground();
  const admin = await root.internalCallerFor(root.ownerId);
  await admin.settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const stack = construction.move();
  return { root, caller: admin, [Symbol.asyncDispose]: () => stack.disposeAsync() };
}

async function setBuddyEnabled(root: ServerTestHarness, enabled: boolean): Promise<void> {
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: enabled } });
}

/** Hatch the owner's buddy with `GRANTS` and a model bound to the buddy role. */
async function hatched(root: ServerTestHarness, caller: Caller): Promise<void> {
  await caller.buddy.hatch();
  await caller.buddy.setGrants({ actions: GRANTS });
  const connection = await root.services.connection.create({
    principal: await root.principalFor(root.ownerId),
    providerId: "custom-openai",
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
      features: { detectServer: false },
    },
  });
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id });
}

function buddyPort(root: ServerTestHarness): (typeof root.app.portability)[number] {
  const descriptor = root.app.portability.find((entity) => entity.kind === "buddy");
  if (descriptor === undefined) {
    throw new Error("the production graph omitted the buddy portability descriptor");
  }
  return descriptor;
}

/** The buddy files an account's export writes, by name. */
async function exportedFiles(root: ServerTestHarness, userId: UserId): Promise<ReadonlyMap<string, Uint8Array>> {
  const files = new Map<string, Uint8Array>();
  for await (const file of buddyPort(root).exportAll(userId, failOnExportNote)) {
    files.set(file.filename, file.bytes);
  }
  return files;
}

function sessionFile(files: ReadonlyMap<string, Uint8Array>, sessionId: BuddyBranchId): Uint8Array {
  const bytes = files.get(`session-${sessionId}.json`);
  if (bytes === undefined) {
    throw new Error(`the export wrote no part for session ${sessionId}`);
  }
  return bytes;
}

// The session part as its file spells it. Only the keys a case changes are named; the rest rides along as the export wrote it.
const sessionWireSchema = z.looseObject({
  ownerUserId: brandedId("UserId"),
  branch: z.looseObject({
    id: typeIdSchema(ID_PREFIX.buddyBranch),
    name: z.string(),
    headSnapshotId: typeIdSchema(ID_PREFIX.buddySnapshot),
    installedSnapshotId: typeIdSchema(ID_PREFIX.buddySnapshot).nullable(),
  }),
  snapshots: z.array(
    z.looseObject({
      id: typeIdSchema(ID_PREFIX.buddySnapshot),
      parentId: typeIdSchema(ID_PREFIX.buddySnapshot).nullable(),
      mergeParentId: typeIdSchema(ID_PREFIX.buddySnapshot).nullable(),
      files: z.record(z.string(), z.string()),
    }),
  ),
  blobs: z.array(z.looseObject({ hash: z.string(), createdAt: z.number(), bytes: z.string() })),
  builds: z.array(z.looseObject({ workloadId: typeIdSchema(ID_PREFIX.workload) })),
  logs: z.array(z.looseObject({ id: typeIdSchema(ID_PREFIX.buddyBuildLog) })),
  entries: z.array(z.json()),
});
type SessionWire = z.infer<typeof sessionWireSchema>;

function wireOf(bytes: Uint8Array): SessionWire {
  return sessionWireSchema.parse(JSON.parse(new TextDecoder().decode(bytes)));
}

function bytesOfWire(part: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(part));
}

// The keys a case rewrites on any part, agent or session; the rest rides along as the export wrote it.
const headerWireSchema = z.looseObject({ schemaVersion: z.int(), ownerUserId: brandedId("UserId"), ownerIdentity: z.json().optional() });

/** A part with its header rewritten, the way an older build or a forger would write it. */
function rewrittenHeader(bytes: Uint8Array, rewrite: (header: z.infer<typeof headerWireSchema>) => object): Uint8Array {
  return bytesOfWire(rewrite(headerWireSchema.parse(JSON.parse(new TextDecoder().decode(bytes)))));
}

/** The part as a build from before login identities wrote it: version 1, no `ownerIdentity`. */
function preIdentityPart(bytes: Uint8Array): Uint8Array {
  return rewrittenHeader(bytes, ({ ownerIdentity: _identity, ...header }) => ({ ...header, schemaVersion: PRE_IDENTITY_VERSION }));
}

function firstOf<T>(items: readonly T[], what: string): T {
  const [first] = items;
  if (first === undefined) {
    throw new Error(`the authored session holds no ${what}`);
  }
  return first;
}

interface Counts {
  readonly branches: number;
  readonly snapshots: number;
  readonly files: number;
  readonly blobs: number;
  readonly builds: number;
  readonly logs: number;
  readonly entries: number;
}

/** What the buddy database holds for `userId`, per table. */
async function countsOf(db: BuddyDb, userId: UserId): Promise<Counts> {
  const owned = (rows: readonly { readonly ownerUserId: UserId }[]): number => rows.filter((row) => row.ownerUserId === userId).length;
  return {
    branches: owned(await db.select({ ownerUserId: buddyBranches.ownerUserId }).from(buddyBranches)),
    snapshots: owned(await db.select({ ownerUserId: buddySnapshots.ownerUserId }).from(buddySnapshots)),
    files: owned(await db.select({ ownerUserId: buddySnapshotFiles.ownerUserId }).from(buddySnapshotFiles)),
    blobs: owned(await db.select({ ownerUserId: buddyBlobs.ownerUserId }).from(buddyBlobs)),
    builds: owned(await db.select({ ownerUserId: buddyBuilds.ownerUserId }).from(buddyBuilds)),
    logs: owned(await db.select({ ownerUserId: buddyBuildLogs.ownerUserId }).from(buddyBuildLogs)),
    entries: owned(await db.select({ ownerUserId: buddyLoopEntries.ownerUserId }).from(buddyLoopEntries)),
  };
}

const NOTHING: Counts = { branches: 0, snapshots: 0, files: 0, blobs: 0, builds: 0, logs: 0, entries: 0 };

async function agentIdOf(root: ServerTestHarness, ownerUserId: UserId): Promise<UserId | undefined> {
  return (await root.db.select({ id: users.id }).from(users).where(eq(users.ownerUserId, ownerUserId))).at(0)?.id;
}

/** Whether `userId` holds a buddy: its status, its agent row, and how many rows the users table holds in all. */
async function buddyHeld(root: ServerTestHarness, userId: UserId): Promise<unknown> {
  const caller = await root.internalCallerFor(userId);
  return { status: await caller.buddy.status(), agent: await agentIdOf(root, userId), users: (await root.db.select({ id: users.id }).from(users)).length };
}

async function grantsOf(root: ServerTestHarness, agentUserId: UserId): Promise<readonly string[]> {
  return (await root.db.select({ action: agentGrants.action }).from(agentGrants).where(eq(agentGrants.agentUserId, agentUserId)))
    .map((row) => row.action)
    .toSorted();
}

/** What the buddy's user sees of their buddy: the sessions, the build session's record, and what waits for approval. */
async function seen(caller: Caller, sessionId: BuddyBranchId): Promise<unknown> {
  return {
    sessions: await caller.buddy.listSessions(),
    transcript: await caller.buddy.transcript({ sessionId }),
    proposals: (await caller.buddy.listProposals()).map((session) => session.id),
    review: await caller.buddy.reviewSession({ sessionId }),
  };
}

test(
  "a backup carries the buddy, and a restore into the same account brings back its sessions, history, build record, context size and installed pointer, and no grant",
  SLOW,
  async () => {
    using replies = finiteReplies("backup", [
      bash("echo made it"),
      writeFile(PLUGIN_MANIFEST_ENTRY, manifest()),
      writeFile(PLUGIN_MAIN_ENTRY, "// weather\n"),
      done("I made a small weather note."),
    ]);
    using held = await freshBuddyDb();
    await using source = await box(held.db, { replies });
    const { root, caller } = source;
    const principal = await root.principalFor(root.ownerId);
    await hatched(root, caller);
    await caller.buddy.setContextSize({ tokens: CONTEXT_TOKENS });
    const scratch = await caller.buddy.startSession({ name: "scratch" });
    const build = await caller.buddy.startSession({ name: "build" });
    builtResult(await runBuild(root, principal, { sessionId: build.id, text: "Make me a weather note." }));
    const screen = await caller.buddy.reviewSession({ sessionId: build.id });
    await caller.buddy.installSession({ sessionId: build.id, pin: present(screen.plugin).pin });

    const before = await seen(caller, build.id);
    const countsBefore = await countsOf(held.db, root.ownerId);
    const agentBefore = await agentIdOf(root, root.ownerId);
    // The authored state is real: a build record, its log and entries, a history of more than one snapshot, an installed
    // session whose proposal is answered, and an untouched second session.
    expect(countsBefore).toMatchObject({ branches: 2, builds: 1, logs: 1 });
    expect(countsBefore.snapshots).toBeGreaterThan(2);
    expect(countsBefore.entries).toBeGreaterThan(2);
    expect(before).toMatchObject({ proposals: [], review: { plugin: { diffBase: "installed", files: [] } } });

    const exported = await readLibraryExport(root);
    expect([...exported.files.keys()].filter((path) => path.startsWith(PORTABLE_DIRECTORIES.buddy)).toSorted()).toEqual(
      ["agent.json", `session-${build.id}.json`, `session-${scratch.id}.json`].map((name) => `${PORTABLE_DIRECTORIES.buddy}${name}`).toSorted(),
    );
    const bundle = await exportLibrary(root);

    // The buddy is gone, and the plugin the user installed stays theirs.
    await caller.buddy.delete();
    expect(await caller.buddy.status()).toEqual({ enabled: true, hatched: false, on: false, activity: "idle" });
    expect(await countsOf(held.db, root.ownerId)).toEqual(NOTHING);
    expect(await agentIdOf(root, root.ownerId)).toBeUndefined();

    expect(await restoreBundle(root, bundle)).toMatchObject({ status: "succeeded", failed: 0 });

    expect(await caller.buddy.status()).toEqual({ enabled: true, hatched: true, on: true, activity: "idle" });
    expect(await seen(caller, build.id)).toEqual(before);
    expect(await countsOf(held.db, root.ownerId)).toEqual(countsBefore);
    // Rows are keyed to the principal the account holds now, so the orphan sweep keeps every one.
    const agentAfter = await agentIdOf(root, root.ownerId);
    expect(agentAfter).toBeDefined();
    expect(agentAfter).not.toBe(agentBefore);
    // The new buddy holds no grants: the user approves them as at hatch, never through a file.
    expect(await grantsOf(root, agentAfter ?? root.ownerId)).toEqual([]);
    expect(
      await root.db
        .select({ tokens: buddySettings.contextTokens })
        .from(buddySettings)
        .where(eq(buddySettings.agentUserId, agentAfter ?? root.ownerId)),
    ).toEqual([{ tokens: CONTEXT_TOKENS }]);
    expect(await root.services.buddy.sweepOrphans()).toBe(0);
    expect(await countsOf(held.db, root.ownerId)).toEqual(countsBefore);
  },
);

test("a restore onto the account that still holds its buddy changes nothing, and never widens a grant the user has since taken back", SLOW, async () => {
  using held = await freshBuddyDb();
  await using source = await box(held.db);
  const { root, caller } = source;
  await hatched(root, caller);
  const first = await caller.buddy.startSession({ name: "first" });
  await caller.buddy.startSession({ name: "second" });
  const bundle = await exportLibrary(root);
  await caller.buddy.setGrants({ actions: ["workspace-write"] });
  const sessionsBefore = await caller.buddy.listSessions();
  const countsBefore = await countsOf(held.db, root.ownerId);
  const agent = await agentIdOf(root, root.ownerId);

  expect(await restoreBundle(root, bundle)).toMatchObject({ status: "succeeded", failed: 0 });

  expect(await caller.buddy.listSessions()).toEqual(sessionsBefore);
  expect(sessionsBefore.map((session) => session.id)).toContain(first.id);
  expect(await countsOf(held.db, root.ownerId)).toEqual(countsBefore);
  expect(await agentIdOf(root, root.ownerId)).toBe(agent);
  expect(await grantsOf(root, agent ?? root.ownerId)).toEqual(["workspace-write"]);
});

test("a restore beside a session of the same name lands the restored one under a free name, and the held session stays", async () => {
  using held = await freshBuddyDb();
  await using source = await box(held.db);
  const { root, caller } = source;
  await hatched(root, caller);
  const original = await caller.buddy.startSession({ name: "notes" });
  const files = await exportedFiles(root, root.ownerId);
  await caller.buddy.deleteSession({ sessionId: original.id });
  const replacement = await caller.buddy.startSession({ name: "notes" });

  const outcome = await buddyPort(root).importFile(root.ownerId, { filename: `session-${original.id}.json`, bytes: sessionFile(files, original.id) });

  expect(outcome).toMatchObject({ ok: true, created: true });
  expect(Object.fromEntries((await caller.buddy.listSessions()).map((session) => [session.id, session.name]))).toEqual({
    [replacement.id]: "notes",
    [original.id]: "notes (restored)",
  });
});

test("the same person's backup restores into their account on a rebuilt box, where the account id is new", SLOW, async () => {
  using sourceHeld = await freshBuddyDb();
  using targetHeld = await freshBuddyDb();
  await using source = await box(sourceHeld.db);
  await using target = await box(targetHeld.db, { ids: createSeededIds(FIXTURE_ID_CURSOR) });
  await hatched(source.root, source.caller);
  const session = await source.caller.buddy.startSession({ name: "mine" });
  const bundle = await exportLibrary(source.root);
  // The rebuilt box minted its owner a new id; the owner signs in with the same handle on both.
  expect(target.root.ownerId).not.toBe(source.root.ownerId);
  expect(await target.caller.buddy.status()).toEqual({ enabled: true, hatched: false, on: false, activity: "idle" });

  expect(await restoreBundle(target.root, bundle)).toMatchObject({ status: "succeeded", failed: 0 });

  expect(await target.caller.buddy.status()).toEqual({ enabled: true, hatched: true, on: true, activity: "idle" });
  expect(await target.caller.buddy.companion()).toMatchObject({ pet: BUDDY_PET_DEFAULT, temperament: BUDDY_TEMPERAMENT_DEFAULT });
  expect((await target.caller.buddy.listSessions()).map((restored) => [restored.id, restored.name])).toEqual([[session.id, "mine"]]);
  expect(await countsOf(targetHeld.db, target.root.ownerId)).toMatchObject({ branches: 1, snapshots: 1 });
  // Nothing lands under the id the file names, and the rows the account now holds survive the orphan sweep.
  expect(await countsOf(targetHeld.db, source.root.ownerId)).toEqual(NOTHING);
  expect(await target.root.services.buddy.sweepOrphans()).toBe(0);
  expect(await grantsOf(target.root, (await agentIdOf(target.root, target.root.ownerId)) ?? target.root.ownerId)).toEqual([]);
});

test("a restore into an account that signs in as someone else is refused by name and writes nothing, not even a hatched buddy", SLOW, async () => {
  using sourceHeld = await freshBuddyDb();
  using targetHeld = await freshBuddyDb();
  await using source = await box(sourceHeld.db);
  await using target = await box(targetHeld.db, { ids: createSeededIds(FIXTURE_ID_CURSOR), ownerHandle: handle("someone-else") });
  await hatched(source.root, source.caller);
  const session = await source.caller.buddy.startSession({ name: "mine" });
  const files = await exportedFiles(source.root, source.root.ownerId);
  const targetBuddy = buddyPort(target.root);

  // Positive control: the account that made the files restores them.
  expect(
    await buddyPort(source.root).importFile(source.root.ownerId, { filename: AGENT_FILE, bytes: files.get(AGENT_FILE) ?? new Uint8Array() }),
  ).toMatchObject({
    ok: true,
  });

  for (const [filename, bytes] of [
    [AGENT_FILE, files.get(AGENT_FILE) ?? new Uint8Array()],
    [`session-${session.id}.json`, sessionFile(files, session.id)],
  ] as const) {
    expect(await targetBuddy.importFile(target.root.ownerId, { filename, bytes })).toMatchObject({
      ok: false,
      error: expect.stringContaining(BUDDY_OP_CODES.backupForeignOwner),
    });
  }
  expect(await target.caller.buddy.status()).toEqual({ enabled: true, hatched: false, on: false, activity: "idle" });
  expect(await agentIdOf(target.root, target.root.ownerId)).toBeUndefined();
  expect(await countsOf(targetHeld.db, source.root.ownerId)).toEqual(NOTHING);
  expect(await countsOf(targetHeld.db, target.root.ownerId)).toEqual(NOTHING);
  expect((await restoreBundle(target.root, await exportLibrary(source.root))).failed).toBeGreaterThan(0);
  expect(await agentIdOf(target.root, target.root.ownerId)).toBeUndefined();
});

interface IdentityCase {
  readonly label: string;
  readonly source: ActorSpec;
  readonly target: ActorSpec;
  readonly restores: boolean;
}

// Every account is minted on its own box, so each case's handles and subjects are its own.
const IDENTITY_CASES: readonly IdentityCase[] = [
  { label: "the same handle", source: { handle: handle("wren") }, target: { handle: handle("wren") }, restores: true },
  { label: "a case variant of the handle", source: { handle: handle("Moss") }, target: { handle: handle("moss") }, restores: true },
  {
    label: "the same SSO subject under another handle",
    source: { handle: handle("fern-a"), externalId: subject("sub-fern") },
    target: { handle: handle("fern-b"), externalId: subject("sub-fern") },
    restores: true,
  },
  { label: "another handle", source: { handle: handle("reed") }, target: { handle: handle("rush") }, restores: false },
  {
    label: "another SSO subject under the same handle",
    source: { handle: handle("sage"), externalId: subject("sub-sage-1") },
    target: { handle: handle("sage"), externalId: subject("sub-sage-2") },
    restores: false,
  },
  {
    label: "an SSO subject against a local handle of the same text",
    source: { handle: handle("ivy-sso"), externalId: subject("ivy") },
    target: { handle: handle("ivy") },
    restores: false,
  },
  {
    label: "a local handle against an SSO subject of the same text",
    source: { handle: handle("oak") },
    target: { handle: handle("oak-sso"), externalId: subject("oak") },
    restores: false,
  },
];

/** An account minted on `root` from `spec`, its buddy hatched with `GRANTS` and one session, and the files its backup writes. */
interface ActorBackup {
  readonly userId: UserId;
  readonly sessionId: BuddyBranchId;
  readonly files: ReadonlyMap<string, Uint8Array>;
}

async function actorBackup(root: ServerTestHarness, spec: ActorSpec, name: string): Promise<ActorBackup> {
  const account = await root.actor(spec);
  const caller = await root.internalCallerFor(account.id);
  await caller.buddy.hatch();
  await caller.buddy.setGrants({ actions: GRANTS });
  const session = await caller.buddy.startSession({ name });
  return { userId: account.id, sessionId: session.id, files: await exportedFiles(root, account.id) };
}

/** What an account holds after a case restores into it. */
interface RestoreView {
  readonly sameId: boolean;
  readonly outcomes: readonly unknown[];
  readonly status: Awaited<ReturnType<ServerTestHarness["services"]["buddy"]["status"]>>;
  readonly sessions: readonly BuddyBranchId[];
  readonly grants: readonly string[];
  readonly counts: Counts;
}

/** The account a case restores into, on its box. */
interface RestoreTarget {
  readonly root: ServerTestHarness;
  readonly buddyDb: BuddyDb;
  readonly userId: UserId;
}

/** Restore both parts of `backup`, each rewritten by `rewrite`, into `into`, and what that account holds after: each
 *  part's creation or refusal code, the buddy's status, sessions, grants and rows. */
async function restoreInto(
  { root, buddyDb, userId }: RestoreTarget,
  backup: ActorBackup,
  rewrite: (bytes: Uint8Array) => Uint8Array = (bytes) => bytes,
): Promise<RestoreView> {
  const port = buddyPort(root);
  const outcomes = [
    await port.importFile(userId, { filename: AGENT_FILE, bytes: rewrite(backup.files.get(AGENT_FILE) ?? new Uint8Array()) }),
    await port.importFile(userId, { filename: `session-${backup.sessionId}.json`, bytes: rewrite(sessionFile(backup.files, backup.sessionId)) }),
  ];
  const caller = await root.internalCallerFor(userId);
  const status = await caller.buddy.status();
  const agent = await agentIdOf(root, userId);
  return {
    // A restore by id would prove nothing about the login, so every case restores under a new id.
    sameId: userId === backup.userId,
    outcomes: outcomes.map((outcome) => (outcome.ok ? { created: outcome.created } : outcome.error.split(":")[0])),
    status,
    // Only a hatched buddy has sessions to list; the status above says which this is.
    sessions: status.hatched ? (await caller.buddy.listSessions()).map((restored) => restored.id) : [],
    grants: agent === undefined ? [] : await grantsOf(root, agent),
    counts: await countsOf(buddyDb, userId),
  };
}

function restoredView(backup: ActorBackup): RestoreView {
  return {
    sameId: false,
    outcomes: [{ created: true }, { created: true }],
    status: { enabled: true, hatched: true, on: true, activity: "idle" },
    sessions: [backup.sessionId],
    grants: [],
    counts: { ...NOTHING, branches: 1, snapshots: 1 },
  };
}

const REFUSED: RestoreView = {
  sameId: false,
  outcomes: [BUDDY_OP_CODES.backupForeignOwner, BUDDY_OP_CODES.backupForeignOwner],
  status: { enabled: true, hatched: false, on: false, activity: "idle" },
  sessions: [],
  grants: [],
  counts: NOTHING,
};

/** A box that signs people in through the scripted OIDC issuer, so every SSO subject it holds comes from that provider. */
async function ssoBox(buddyDb: BuddyDb, ids?: SeededIds): Promise<AuthModeRoot> {
  await using construction = new AsyncDisposableStack();
  const root = construction.use(await createAuthModeRoot("oidc", { buddyDb, startJobs: false, ...(ids === undefined ? {} : { ids }) }));
  await setBuddyEnabled(root, true);
  construction.move();
  return root;
}

test("a backup restores on another box only into the account with the same login: its SSO subject, else its handle", SLOW, async () => {
  using sourceHeld = await freshBuddyDb();
  using targetHeld = await freshBuddyDb();
  await using source = await ssoBox(sourceHeld.db);
  await using target = await ssoBox(targetHeld.db, createSeededIds(FIXTURE_ID_CURSOR));

  for (const { label, source: made, target: restoring, restores } of IDENTITY_CASES) {
    const backup = await actorBackup(source, made, label);
    const account = await target.actor(restoring);

    expect({ label, ...(await restoreInto({ root: target, buddyDb: targetHeld.db, userId: account.id }, backup)) }).toEqual({
      label,
      ...(restores ? restoredView(backup) : REFUSED),
    });
  }
});

test("an SSO backup restores only where the same identity provider signs its subject in", SLOW, async () => {
  using sourceHeld = await freshBuddyDb();
  using targetHeld = await freshBuddyDb();
  using plainHeld = await freshBuddyDb();
  await using source = await ssoBox(sourceHeld.db);
  await using target = await ssoBox(targetHeld.db, createSeededIds(FIXTURE_ID_CURSOR));
  // A third id range, so no account on one box shares an id with an account on another.
  await using plain = await box(plainHeld.db, { ids: createSeededIds(FIXTURE_ID_CURSOR + FIXTURE_ID_CURSOR / 2) });
  const heron = subject("sub-heron");
  const viaProvider = await actorBackup(source, { handle: handle("heron-sso"), externalId: heron }, "provider");
  const viaNone = await actorBackup(plain.root, { handle: handle("heron-plain"), externalId: heron }, "none");
  const identityOf = (backup: ActorBackup): LoginIdentity =>
    loginIdentitySchema.parse(headerWireSchema.parse(JSON.parse(new TextDecoder().decode(backup.files.get(AGENT_FILE) ?? new Uint8Array()))).ownerIdentity);

  // The OIDC box records the provider beside the subject; the box that verifies no provider records the subject alone.
  expect({ viaProvider: identityOf(viaProvider), viaNone: identityOf(viaNone) }).toEqual({
    viaProvider: { provider: "sso", issuer: expect.any(String), subject: heron },
    viaNone: { provider: "sso", subject: heron },
  });

  // The box that verifies no provider cannot tell whose subject it holds, so it restores neither file.
  await (await plain.root.internalCallerFor(viaNone.userId)).buddy.delete();
  expect(await restoreInto({ root: plain.root, buddyDb: plainHeld.db, userId: viaNone.userId }, viaProvider)).toEqual(REFUSED);

  const account = await target.actor({ handle: handle("heron-target"), externalId: heron });
  const accountCaller = await target.internalCallerFor(account.id);
  const otherProvider = (bytes: Uint8Array): Uint8Array =>
    rewrittenHeader(bytes, (header) => ({ ...header, ownerIdentity: { ...loginIdentitySchema.parse(header.ownerIdentity), issuer: OTHER_ISSUER } }));
  expect(await restoreInto({ root: target, buddyDb: targetHeld.db, userId: account.id }, viaProvider, otherProvider)).toEqual(REFUSED);
  // A file that names no provider restores by its subject on a box with exactly one provider.
  expect(await restoreInto({ root: target, buddyDb: targetHeld.db, userId: account.id }, viaNone)).toEqual(restoredView(viaNone));
  await accountCaller.buddy.delete();
  expect(await restoreInto({ root: target, buddyDb: targetHeld.db, userId: account.id }, viaProvider)).toEqual(restoredView(viaProvider));
});

test("a part from before parts named their maker's login restores by id only, and a part whose version and identity disagree is refused", SLOW, async () => {
  using sourceHeld = await freshBuddyDb();
  using targetHeld = await freshBuddyDb();
  await using source = await box(sourceHeld.db);
  await using target = await box(targetHeld.db, { ids: createSeededIds(FIXTURE_ID_CURSOR) });
  await hatched(source.root, source.caller);
  const session = await source.caller.buddy.startSession({ name: "old" });
  const files = await exportedFiles(source.root, source.root.ownerId);
  const sessionName = `session-${session.id}.json`;
  const parts = [
    [AGENT_FILE, files.get(AGENT_FILE) ?? new Uint8Array()],
    [sessionName, sessionFile(files, session.id)],
  ] as const;

  // The rebuilt box's owner signs in as the maker did, and the current parts restore there.
  for (const [filename, bytes] of parts) {
    expect(await buddyPort(target.root).importFile(target.root.ownerId, { filename, bytes })).toMatchObject({ ok: true, created: true });
  }
  await target.caller.buddy.delete();

  // The same parts as an older build wrote them carry no login, so the new id refuses them and nothing is written.
  for (const [filename, bytes] of parts) {
    expect(await buddyPort(target.root).importFile(target.root.ownerId, { filename, bytes: preIdentityPart(bytes) })).toMatchObject({
      ok: false,
      error: expect.stringContaining(BUDDY_OP_CODES.backupForeignOwner),
    });
  }
  expect(await agentIdOf(target.root, target.root.ownerId)).toBeUndefined();
  expect(await countsOf(targetHeld.db, target.root.ownerId)).toEqual(NOTHING);

  // A current part that lost its identity, or an old part that carries one, is not a file any build wrote.
  const currentWithout = rewrittenHeader(sessionFile(files, session.id), ({ ownerIdentity: _identity, ...header }) => header);
  const oldWith = rewrittenHeader(sessionFile(files, session.id), (header) => ({ ...header, schemaVersion: PRE_IDENTITY_VERSION }));
  for (const bytes of [currentWithout, oldWith]) {
    expect(await buddyPort(source.root).importFile(source.root.ownerId, { filename: sessionName, bytes })).toMatchObject({
      ok: false,
      error: expect.stringContaining("do not match"),
    });
  }

  // The old parts still restore into the account whose id they name.
  await source.caller.buddy.delete();
  for (const [filename, bytes] of parts) {
    expect(await buddyPort(source.root).importFile(source.root.ownerId, { filename, bytes: preIdentityPart(bytes) })).toMatchObject({
      ok: true,
      created: true,
    });
  }
  expect((await source.caller.buddy.listSessions()).map((restored) => restored.id)).toEqual([session.id]);
});

test("a part whose id names another account on this box is that account's, even when it records the restoring account's login", async () => {
  using held = await freshBuddyDb();
  await using source = await box(held.db);
  const { root } = source;
  const maker = await root.actor({ handle: handle("kestrel") });
  const makerCaller = await root.internalCallerFor(maker.id);
  await makerCaller.buddy.hatch();
  const session = await makerCaller.buddy.startSession({ name: "theirs" });
  const made = sessionFile(await exportedFiles(root, maker.id), session.id);
  // The maker's buddy is gone, so no row the part names is held; the maker's account stays.
  await makerCaller.buddy.delete();
  const account = await root.actor({ handle: handle("merlin") });
  const accountLogin: LoginIdentity = { provider: "local", handle: account.handle };
  const recording = (userId: UserId): Uint8Array => rewrittenHeader(made, (header) => ({ ...header, ownerUserId: userId, ownerIdentity: accountLogin }));

  expect(await buddyPort(root).importFile(account.id, { filename: "collide.json", bytes: recording(maker.id) })).toMatchObject({
    ok: false,
    error: expect.stringContaining(BUDDY_OP_CODES.backupForeignOwner),
  });
  expect(await agentIdOf(root, account.id)).toBeUndefined();
  expect(await countsOf(held.db, account.id)).toEqual(NOTHING);

  // Positive control: the same part under an id no account here holds restores by the login it records.
  expect(await buddyPort(root).importFile(account.id, { filename: "fresh.json", bytes: recording(root.idSource.userId()) })).toMatchObject({
    ok: true,
    created: true,
  });
  expect((await (await root.internalCallerFor(account.id)).buddy.listSessions()).map((restored) => restored.id)).toEqual([session.id]);
});

test("a member of the same box cannot restore the owner's buddy, and the owner's rows stay the owner's", async () => {
  using held = await freshBuddyDb();
  await using source = await box(held.db);
  const { root, caller } = source;
  await hatched(root, caller);
  const session = await caller.buddy.startSession({ name: "private" });
  const files = await exportedFiles(root, root.ownerId);
  const member = await root.actor();
  const owned = await countsOf(held.db, root.ownerId);

  const outcome = await buddyPort(root).importFile(member.id, { filename: `session-${session.id}.json`, bytes: sessionFile(files, session.id) });

  expect(outcome).toMatchObject({ ok: false, error: expect.stringContaining(BUDDY_OP_CODES.backupForeignOwner) });
  expect(await countsOf(held.db, member.id)).toEqual(NOTHING);
  expect(await agentIdOf(root, member.id)).toBeUndefined();
  expect(await countsOf(held.db, root.ownerId)).toEqual(owned);
});

test("a restore while the instance switch is off writes nothing and names the switch; switched on, the same files restore", SLOW, async () => {
  using held = await freshBuddyDb();
  await using source = await box(held.db);
  const { root, caller } = source;
  await hatched(root, caller);
  const session = await caller.buddy.startSession({ name: "kept" });
  const files = await exportedFiles(root, root.ownerId);
  const bundle = await exportLibrary(root);
  await caller.buddy.delete();
  await setBuddyEnabled(root, false);

  for (const [filename, bytes] of [
    ["agent.json", files.get("agent.json") ?? new Uint8Array()],
    [`session-${session.id}.json`, sessionFile(files, session.id)],
  ] as const) {
    expect(await buddyPort(root).importFile(root.ownerId, { filename, bytes })).toMatchObject({
      ok: false,
      error: expect.stringContaining(BUDDY_OP_CODES.disabled),
    });
  }
  expect((await restoreBundle(root, bundle)).failed).toBeGreaterThan(0);
  expect(await agentIdOf(root, root.ownerId)).toBeUndefined();
  expect(await countsOf(held.db, root.ownerId)).toEqual(NOTHING);

  await setBuddyEnabled(root, true);
  expect(await restoreBundle(root, bundle)).toMatchObject({ status: "succeeded", failed: 0 });
  expect((await caller.buddy.listSessions()).map((restored) => restored.id)).toEqual([session.id]);
});

test("a backup from an account that never hatched carries no buddy, and restores cleanly beside a buddy and onto a box without one", SLOW, async () => {
  using bareHeld = await freshBuddyDb();
  using hatchedHeld = await freshBuddyDb();
  await using bare = await box(bareHeld.db);
  await using other = await box(hatchedHeld.db);
  await hatched(other.root, other.caller);
  const kept = await other.caller.buddy.startSession({ name: "kept" });
  const buddyRows = await countsOf(hatchedHeld.db, other.root.ownerId);

  const exported = await readLibraryExport(bare.root);
  expect([...exported.files.keys()].filter((path) => path.startsWith(PORTABLE_DIRECTORIES.buddy))).toEqual([]);
  const bundle = await exportLibrary(bare.root);

  expect(await restoreBundle(other.root, bundle)).toMatchObject({ status: "succeeded", failed: 0 });
  expect((await other.caller.buddy.listSessions()).map((session) => session.id)).toEqual([kept.id]);
  expect(await countsOf(hatchedHeld.db, other.root.ownerId)).toEqual(buddyRows);

  using freshHeld = await freshBuddyDb();
  await using fresh = await box(freshHeld.db);
  expect(await restoreBundle(fresh.root, bundle)).toMatchObject({ status: "succeeded", failed: 0 });
  expect(await fresh.caller.buddy.status()).toEqual({ enabled: true, hatched: false, on: false, activity: "idle" });
  expect(await agentIdOf(fresh.root, fresh.root.ownerId)).toBeUndefined();
});

test("a part that is damaged, newer than this build or names another account's rows is refused whole and writes nothing", async () => {
  using held = await freshBuddyDb();
  await using source = await box(held.db);
  const { root, caller } = source;
  await hatched(root, caller);
  const session = await caller.buddy.startSession({ name: "base" });
  const original = sessionFile(await exportedFiles(root, root.ownerId), session.id);
  await caller.buddy.delete();
  const unhatched = await buddyHeld(root, root.ownerId);
  expect(unhatched).toMatchObject({ status: { enabled: true, hatched: false, on: false, activity: "idle" }, agent: undefined });
  const part = wireOf(original);
  const rootSnapshot = firstOf(part.snapshots, "snapshot");
  const orphan = root.idSource.typeId(ID_PREFIX.buddySnapshot);
  const withFile = (hash: string, bytes: string): SessionWire => ({
    ...part,
    snapshots: [{ ...rootSnapshot, files: { "main.ts": hash } }],
    blobs: [{ hash, createdAt: 1, bytes: btoa(bytes) }],
  });
  const build = (): SessionWire["builds"][number] => ({
    workloadId: root.idSource.typeId(ID_PREFIX.workload),
    startSeq: 0,
    ordinal: 0,
    preamble: "",
    outcome: null,
    endedAt: null,
    createdAt: 1,
  });
  const cases = [
    ["a blob that is not the bytes its hash names", withFile(HASH_OF_A, "b"), "does not hold the bytes its hash names"],
    ["a head the file does not hold", { ...part, branch: { ...part.branch, headSnapshotId: orphan } }, "is not among the snapshots"],
    ["a snapshot that names a parent the file lacks", { ...part, snapshots: [{ ...rootSnapshot, parentId: orphan }] }, "names a parent the file does not hold"],
    [
      "a path outside the workspace",
      { ...withFile(HASH_OF_A, "a"), snapshots: [{ ...rootSnapshot, files: { "../escape": HASH_OF_A } }] },
      "a path outside the workspace",
    ],
    ["a loop entry no reader accepts", { ...part, entries: [{ seq: 1, body: { kind: "nonsense" }, createdAt: 1 }] }, "is not a record this version reads"],
    ["two builds at one place in the session", { ...part, builds: [build(), build()] }, "build ordinal 0 appears twice"],
  ] as const;
  for (const [label, forged, reason] of cases) {
    const outcome = await buddyPort(root).importFile(root.ownerId, { filename: "forged.json", bytes: bytesOfWire(forged) });
    expect({ label, outcome }).toMatchObject({ outcome: { ok: false, error: expect.stringContaining(`${BUDDY_OP_CODES.backupRefused}: `) } });
    expect({ label, outcome }).toMatchObject({ outcome: { error: expect.stringContaining(reason) } });
    expect({ label, counts: await countsOf(held.db, root.ownerId) }).toEqual({ label, counts: NOTHING });
    // A refused part hatches nothing: no agent row, no companion, and the account still reads as never hatched.
    expect({ label, held: await buddyHeld(root, root.ownerId) }).toEqual({ label, held: unhatched });
  }

  const newer = new TextDecoder().decode(original).replace(/"schemaVersion": \d+/u, '"schemaVersion": 999');
  expect(await buddyPort(root).importFile(root.ownerId, { filename: "newer.json", bytes: new TextEncoder().encode(newer) })).toMatchObject({
    ok: false,
    error: expect.stringContaining("newer version of orbweaver"),
  });
  expect(await countsOf(held.db, root.ownerId)).toEqual(NOTHING);

  // Positive control: a hand-made part holding a blob that matches its hash restores, with the blob's bytes.
  expect(await buddyPort(root).importFile(root.ownerId, { filename: "good.json", bytes: bytesOfWire(withFile(HASH_OF_A, "a")) })).toMatchObject({
    ok: true,
    created: true,
  });
  expect(await countsOf(held.db, root.ownerId)).toMatchObject({ branches: 1, snapshots: 1, files: 1, blobs: 1 });
  expect(await buddyHeld(root, root.ownerId)).toMatchObject({ status: { enabled: true, hatched: true, on: true, activity: "idle" } });
  expect(
    (await held.db.select({ bytes: buddyBlobs.bytes }).from(buddyBlobs).where(eq(buddyBlobs.hash, HASH_OF_A))).map((row) =>
      new TextDecoder().decode(row.bytes),
    ),
  ).toEqual(["a"]);
});

test("a part naming a snapshot, branch, log or build another account holds is refused whole, and that account's rows stay as they were", SLOW, async () => {
  using replies = finiteReplies("collide", [bash("echo mine"), done("Done.")]);
  using held = await freshBuddyDb();
  await using source = await box(held.db, { replies });
  const { root, caller } = source;
  await hatched(root, caller);
  const session = await caller.buddy.startSession({ name: "theirs" });
  builtResult(await runBuild(root, await root.principalFor(root.ownerId), { sessionId: session.id, text: "Echo." }));
  const member = await root.actor();
  const ownerRows = await countsOf(held.db, root.ownerId);
  const memberBefore = await buddyHeld(root, member.id);
  expect(memberBefore).toMatchObject({ status: { enabled: true, hatched: false, on: false, activity: "idle" }, agent: undefined });
  const part = wireOf(sessionFile(await exportedFiles(root, root.ownerId), session.id));
  const rootSnapshot = firstOf(part.snapshots, "snapshot");
  const build = firstOf(part.builds, "build");
  const log = firstOf(part.logs, "log");
  // The member's own part: one new snapshot and branch under the member's id, with one id of the owner's session in it.
  const snapshot = { ...rootSnapshot, id: root.idSource.typeId(ID_PREFIX.buddySnapshot) };
  const lone: SessionWire = {
    ...part,
    ownerUserId: member.id,
    snapshots: [snapshot],
    blobs: [],
    builds: [],
    logs: [],
    entries: [],
    branch: { ...part.branch, id: root.idSource.typeId(ID_PREFIX.buddyBranch), name: "stolen", headSnapshotId: snapshot.id, installedSnapshotId: null },
  };
  const cases = [
    ["snapshot", { ...lone, snapshots: [{ ...snapshot, id: rootSnapshot.id }], branch: { ...lone.branch, headSnapshotId: rootSnapshot.id } }],
    ["build", { ...lone, builds: [build] }],
    ["log", { ...lone, logs: [log] }],
    ["branch", { ...lone, branch: { ...lone.branch, id: part.branch.id } }],
  ] as const;
  for (const [label, forged] of cases) {
    const outcome = await buddyPort(root).importFile(member.id, { filename: "reuse.json", bytes: bytesOfWire(forged) });
    expect({ label, outcome }).toMatchObject({ outcome: { ok: false, error: expect.stringContaining("another account") } });
    expect({ label, counts: await countsOf(held.db, member.id) }).toEqual({ label, counts: NOTHING });
    expect({ label, held: await buddyHeld(root, member.id) }).toEqual({ label, held: memberBefore });
  }
  expect(await countsOf(held.db, root.ownerId)).toEqual(ownerRows);

  // Positive control: the same part without the owner's id restores for the member.
  expect(await buddyPort(root).importFile(member.id, { filename: "own.json", bytes: bytesOfWire(lone) })).toMatchObject({ ok: true, created: true });
  expect(await countsOf(held.db, member.id)).toMatchObject({ branches: 1, snapshots: 1 });
  expect(await countsOf(held.db, root.ownerId)).toEqual(ownerRows);
});

test("the parts restore in either order and each alone leaves a hatched buddy whose rows the orphan sweep keeps", async () => {
  using held = await freshBuddyDb();
  await using source = await box(held.db);
  const { root, caller } = source;
  await hatched(root, caller);
  // A set context size gives the agent part a row of its own to restore whichever part comes first.
  await caller.buddy.setContextSize({ tokens: CONTEXT_TOKENS });
  const session = await caller.buddy.startSession({ name: "alone" });
  const files = await exportedFiles(root, root.ownerId);
  const agentFile = files.get("agent.json") ?? new Uint8Array();
  const part = sessionFile(files, session.id);
  const port = buddyPort(root);

  for (const order of [
    [`session-${session.id}.json`, "agent.json"],
    ["agent.json", `session-${session.id}.json`],
  ] as const) {
    await caller.buddy.delete();
    expect(await agentIdOf(root, root.ownerId)).toBeUndefined();
    const [firstName] = order;
    const first = await port.importFile(root.ownerId, { filename: firstName, bytes: firstName === "agent.json" ? agentFile : part });
    expect(first).toMatchObject({ ok: true, created: true });
    // One part alone is already a hatched buddy, and the sweep removes nothing of it.
    expect(await caller.buddy.status()).toEqual({ enabled: true, hatched: true, on: true, activity: "idle" });
    expect(await root.services.buddy.sweepOrphans()).toBe(0);
    const second = await port.importFile(root.ownerId, { filename: order[1], bytes: order[1] === "agent.json" ? agentFile : part });
    expect(second).toMatchObject({ ok: true, created: true });
    expect((await caller.buddy.listSessions()).map((restored) => restored.id)).toEqual([session.id]);
    const agent = await agentIdOf(root, root.ownerId);
    expect(await grantsOf(root, agent ?? root.ownerId)).toEqual([]);
    expect(await root.services.buddy.sweepOrphans()).toBe(0);
    expect(await countsOf(held.db, root.ownerId)).toMatchObject({ branches: 1, snapshots: 1 });
  }
});

test("a SillyTavern profile export carries nothing of the buddy and does not name it, while the account's own backup does", SLOW, async () => {
  using held = await freshBuddyDb();
  await using source = await box(held.db);
  const { root, caller } = source;
  await hatched(root, caller);
  await caller.buddy.startSession({ name: "private" });
  expect([...(await readLibraryExport(root)).files.keys()].some((path) => path.startsWith(PORTABLE_DIRECTORIES.buddy))).toBe(true);

  const dryRun = await root.http.request(stProfileExportPath(true));
  expect(dryRun.status).toBe(200);
  expect(stExportReportSchema.parse(await dryRun.json()).left.filter((left) => left.kind === "buddy")).toEqual([]);
  const zip = await root.http.request(stProfileExportPath(false));
  expect(zip.status).toBe(200);
  const staged = await extractZip(new Uint8Array(await zip.arrayBuffer()));
  try {
    expect(staged.entries.length).toBeGreaterThan(0);
    expect(staged.entries.filter((entry) => /buddy|session-/u.test(entry.path))).toEqual([]);
  } finally {
    await staged.dispose();
  }
});

test("a session name past the limit in a backup file is clipped to the limit", async () => {
  using held = await freshBuddyDb();
  await using source = await box(held.db);
  const { root, caller } = source;
  await hatched(root, caller);
  const session = await caller.buddy.startSession({ name: "short" });
  const part = wireOf(sessionFile(await exportedFiles(root, root.ownerId), session.id));
  await caller.buddy.deleteSession({ sessionId: session.id });

  const long = "n".repeat(BUDDY_SESSION_NAME_MAX + 50);
  const outcome = await buddyPort(root).importFile(root.ownerId, {
    filename: "long.json",
    bytes: bytesOfWire({ ...part, branch: { ...part.branch, name: long } }),
  });

  expect(outcome).toMatchObject({ ok: true, created: true });
  expect((await caller.buddy.listSessions()).map((restored) => restored.name)).toEqual([long.slice(0, BUDDY_SESSION_NAME_MAX)]);
});
