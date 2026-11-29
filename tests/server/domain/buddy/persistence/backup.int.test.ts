// A user's backup carries their buddy, and a restore brings it back for the same user only (D362): the grants and context
// size in the main database, and every session's snapshots, files, builds, build logs and loop record in the buddy
// database. Restore is refused by name for another account, follows the instance switch, writes nothing for a part
// that is damaged or names another account's rows, and leaves rows the orphan sweep keeps. Storage-subject suite:
// the backup's subject is the rows it writes, which no production read shows whole (the agent row, the grants, the
// build logs and the agent id every buddy row carries).
// @subject packages/server/src/domain/buddy/verbs/portability.ts
// @subject packages/server/src/domain/buddy/persistence/portability.ts
// @subject packages/server/src/domain/buddy/substrate/portability.ts
// @subject packages/server/src/primitives/serde/buddy/index.ts
import { spawn } from "node:child_process";
import type { AgentAction } from "@orb/contracts/identity";
import { AUTH_FALLBACK_KEY, AUTH_MODE_KEY, CSRF_HEADER } from "@orb/contracts/identity";
import { stExportReportSchema, stProfileExportPath } from "@orb/contracts/import";
import { BUDDY_TASK } from "@orb/contracts/inference";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import { PORTABLE_DIRECTORIES } from "@orb/contracts/portability";
import type { BuddyDb } from "@orb/db";
import { agentGrants, buddySettings, users } from "@orb/db";
import { buddyBlobs, buddyBranches, buddyBuildLogs, buddyBuilds, buddyLoopEntries, buddySnapshotFiles, buddySnapshots } from "@orb/db/buddy-schema";
import type { BuddyBranchId, UserId } from "@orb/kit/ids";
import { brandedId, ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import type { SeededIds } from "@orb/testkit/iso";
import { createSeededIds, FIXTURE_ID_CURSOR, finiteReplies, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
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

const SLOW = { tags: ["slow" as const], timeout: 180_000 };
const USAGE = { promptTokens: 100, completionTokens: 10 };
const GRANTS = ["workspace-write", "build", "test-run"] as const satisfies readonly AgentAction[];
const CONTEXT_TOKENS = 4096;
const LOOPBACK = "127.0.0.1";
// SHA-256 of "a": the one blob the hand-made parts carry, so a part's hash is a fact and not a call to the code under test.
const HASH_OF_A = "ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb";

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

/** A local box whose loopback requests act as its owner, over `buddyDb` and a scripted model, with the buddy switched on. */
async function box(buddyDb: BuddyDb, options: { readonly replies?: Replies; readonly ids?: SeededIds } = {}): Promise<Box> {
  await using construction = new AsyncDisposableStack();
  const { replies, ids } = options;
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
  "a backup carries the buddy, and a restore into the same account brings back its sessions, history, build record, grants and installed pointer",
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
    await caller.buddy.installSession({ sessionId: build.id, pin: screen.pin });

    const before = await seen(caller, build.id);
    const countsBefore = await countsOf(held.db, root.ownerId);
    const agentBefore = await agentIdOf(root, root.ownerId);
    // The authored state is real: a build record, its log and entries, a history of more than one snapshot, an installed
    // session whose proposal is answered, and an untouched second session.
    expect(countsBefore).toMatchObject({ branches: 2, builds: 1, logs: 1 });
    expect(countsBefore.snapshots).toBeGreaterThan(2);
    expect(countsBefore.entries).toBeGreaterThan(2);
    expect(before).toMatchObject({ proposals: [], review: { diffBase: "installed", files: [] } });

    const exported = await readLibraryExport(root);
    expect([...exported.files.keys()].filter((path) => path.startsWith(PORTABLE_DIRECTORIES.buddy)).toSorted()).toEqual(
      ["agent.json", `session-${build.id}.json`, `session-${scratch.id}.json`].map((name) => `${PORTABLE_DIRECTORIES.buddy}${name}`).toSorted(),
    );
    const bundle = await exportLibrary(root);

    // The buddy is gone, and the plugin the user installed stays theirs.
    await caller.buddy.delete();
    expect(await caller.buddy.status()).toEqual({ hatched: false });
    expect(await countsOf(held.db, root.ownerId)).toEqual(NOTHING);
    expect(await agentIdOf(root, root.ownerId)).toBeUndefined();

    expect(await restoreBundle(root, bundle)).toMatchObject({ status: "succeeded", failed: 0 });

    expect(await caller.buddy.status()).toEqual({ hatched: true });
    expect(await seen(caller, build.id)).toEqual(before);
    expect(await countsOf(held.db, root.ownerId)).toEqual(countsBefore);
    // Rows are keyed to the principal the account holds now, so the orphan sweep keeps every one.
    const agentAfter = await agentIdOf(root, root.ownerId);
    expect(agentAfter).toBeDefined();
    expect(agentAfter).not.toBe(agentBefore);
    expect(await grantsOf(root, agentAfter ?? root.ownerId)).toEqual([...GRANTS].toSorted());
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

test("a restore into another account is refused by name and writes nothing, not even a hatched buddy", SLOW, async () => {
  using sourceHeld = await freshBuddyDb();
  using targetHeld = await freshBuddyDb();
  await using source = await box(sourceHeld.db);
  await using target = await box(targetHeld.db, { ids: createSeededIds(FIXTURE_ID_CURSOR) });
  await hatched(source.root, source.caller);
  const session = await source.caller.buddy.startSession({ name: "mine" });
  const files = await exportedFiles(source.root, source.root.ownerId);
  const targetBuddy = buddyPort(target.root);

  // Positive control: the account that made the files restores them.
  expect(
    await buddyPort(source.root).importFile(source.root.ownerId, { filename: "agent.json", bytes: files.get("agent.json") ?? new Uint8Array() }),
  ).toMatchObject({
    ok: true,
  });

  for (const [filename, bytes] of [
    ["agent.json", files.get("agent.json") ?? new Uint8Array()],
    [`session-${session.id}.json`, sessionFile(files, session.id)],
  ] as const) {
    expect(await targetBuddy.importFile(target.root.ownerId, { filename, bytes })).toMatchObject({
      ok: false,
      error: expect.stringContaining(BUDDY_OP_CODES.backupForeignOwner),
    });
  }
  expect(await target.caller.buddy.status()).toEqual({ hatched: false });
  expect(await agentIdOf(target.root, target.root.ownerId)).toBeUndefined();
  expect(await countsOf(targetHeld.db, source.root.ownerId)).toEqual(NOTHING);
  expect(await countsOf(targetHeld.db, target.root.ownerId)).toEqual(NOTHING);
  expect((await restoreBundle(target.root, await exportLibrary(source.root))).failed).toBeGreaterThan(0);
  expect(await agentIdOf(target.root, target.root.ownerId)).toBeUndefined();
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
  expect(await fresh.caller.buddy.status()).toEqual({ hatched: false });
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
  const part = wireOf(original);
  const rootSnapshot = firstOf(part.snapshots, "snapshot");
  const orphan = root.idSource.typeId(ID_PREFIX.buddySnapshot);
  const withFile = (hash: string, bytes: string): SessionWire => ({
    ...part,
    snapshots: [{ ...rootSnapshot, files: { "main.ts": hash } }],
    blobs: [{ hash, createdAt: 1, bytes: btoa(bytes) }],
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
  ] as const;
  for (const [label, forged, reason] of cases) {
    const outcome = await buddyPort(root).importFile(root.ownerId, { filename: "forged.json", bytes: bytesOfWire(forged) });
    expect({ label, outcome }).toMatchObject({ outcome: { ok: false, error: expect.stringContaining(`${BUDDY_OP_CODES.backupRefused}: `) } });
    expect({ label, outcome }).toMatchObject({ outcome: { error: expect.stringContaining(reason) } });
    expect({ label, counts: await countsOf(held.db, root.ownerId) }).toEqual({ label, counts: NOTHING });
  }

  const newer = new TextDecoder().decode(original).replace('"schemaVersion": 1', '"schemaVersion": 999');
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
    expect(await caller.buddy.status()).toEqual({ hatched: true });
    expect(await root.services.buddy.sweepOrphans()).toBe(0);
    const second = await port.importFile(root.ownerId, { filename: order[1], bytes: order[1] === "agent.json" ? agentFile : part });
    expect(second).toMatchObject({ ok: true, created: true });
    expect((await caller.buddy.listSessions()).map((restored) => restored.id)).toEqual([session.id]);
    const agent = await agentIdOf(root, root.ownerId);
    expect(await grantsOf(root, agent ?? root.ownerId)).toEqual([...GRANTS].toSorted());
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
