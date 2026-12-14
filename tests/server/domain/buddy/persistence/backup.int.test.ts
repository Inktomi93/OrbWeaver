// A user's backup carries their buddy, and a restore brings it back for the same user only (D362): the companion and
// context size in the main database, and the drafts, the chat record, the facts and every session's
// snapshots, files, builds, build logs, loop record, limit and memory calls in the buddy database; never a grant. A fact
// keeps its consent only from a part made under the familiar the account holds. A part names its maker by id and by login identity, so the same person's backup restores on a rebuilt box
// where the account id is new. Restore is refused by name for an account that signs in as someone else, follows the
// instance switch, writes nothing for a part that is damaged, stamped past the restore time or names another account's
// rows, leaves no familiar it hatched when a later write fails, and leaves rows the orphan sweep keeps. Storage-subject suite:
// the backup's subject is the rows it writes, which no production read shows whole (the agent row, the grants, the
// build logs and the agent id every buddy row carries).
// @subject packages/server/src/domain/buddy/verbs/portability.ts
// @subject packages/server/src/domain/buddy/persistence/portability.ts
// @subject packages/server/src/domain/buddy/substrate/portability.ts
// @subject packages/server/src/domain/buddy/codec/index.ts
// @subject packages/server/src/domain/sessions/verbs/login-identity.ts
// @subject packages/server/src/domain/sessions/substrate/login-identity.ts

import { spawn } from "node:child_process";
import type { BuddyReactionSource } from "@orb/contracts/buddy";
import {
  BUDDY_BUILD_OUTCOMES,
  BUDDY_EVENTS,
  BUDDY_FOODS,
  BUDDY_MEMORY_TEXT_MAX,
  BUDDY_OWN_PET_PACK,
  BUDDY_OWN_SHEET_GRID,
  BUDDY_PET_DEFAULT,
  BUDDY_REACTION_SOURCES,
  BUDDY_REFUSAL_SUBJECT,
  BUDDY_SESSION_NAME_MAX,
  BUDDY_SETTINGS_PROPOSAL_PATH,
  BUDDY_STAT_MAX,
  BUDDY_TEMPERAMENT_DEFAULT,
} from "@orb/contracts/buddy";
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
import { stExportReportSchema } from "@orb/contracts/import";
import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import { PORTABLE_DIRECTORIES } from "@orb/contracts/portability";
import type { LoginIdentity } from "@orb/contracts/session";
import { loginIdentitySchema } from "@orb/contracts/session";
import type { BuddyDb } from "@orb/db";
import { agentGrants, buddies, buddyDrawnSheets, buddySettings, users } from "@orb/db";
import {
  buddyBlobs,
  buddyBranches,
  buddyBuildLogs,
  buddyBuilds,
  buddyChatEntries,
  buddyDrafts,
  buddyLoopEntries,
  buddyMemories,
  buddyMemoryCalls,
  buddySessionLimits,
  buddySnapshotFiles,
  buddySnapshots,
} from "@orb/db/buddy-schema";
import type { AssetId, BuddyBranchId, ExternalId, Handle, UserConnectionId, UserId } from "@orb/kit/ids";
import { brandedId, ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { UnreadableJsonText } from "@orb/kit/json";
import { SECRET_SHAPE_MARKER } from "@orb/kit/secret-redaction";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import type { SeededIds } from "@orb/testkit/iso";
import { createSeededIds, FIXTURE_ID_CURSOR, finiteReplies, nonEmpty, PUBLIC_PEER_ADDRESS, present } from "@orb/testkit/iso";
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
  makeAssetBytes,
  makeSizedImageBytes,
  readLibraryExport,
  restoreBundle,
  SECRET_BOX_TEST_KEY,
  SIGNED_IN_ROUTE,
  seedAsset,
} from "@orb/testkit/node/composed";
import { failOnExportNote } from "@orb/testkit/node/helpers";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { stProfileExportPath } from "#contracts/import/st-export.ts";
import { BUDDY_BACKUP_CLOCK_SKEW_MS } from "#server/domain/buddy/codec/index.ts";
import { BUDDY_MESSAGES, BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";
import { builtResult, runBuild } from "../verbs/build-run.ts";

type CorpusProviderCompletion = NonNullable<ReturnType<NonNullable<Parameters<typeof createCorpusProviderExecution>[0]["completion"]>>>;
type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;
type ActorSpec = NonNullable<Parameters<ServerTestHarness["actor"]>[0]>;

const SLOW = { tags: ["slow" as const], timeout: 180_000 };
const USAGE = { promptTokens: 100, completionTokens: 10 };
const GRANTS = ["workspace-write", "build", "test-run"] as const satisfies readonly AgentAction[];
// A size the buddy can run a step in: below it the fixed prompt and the reply cap it sends leave no room (the same rule
// chat's fit uses), so a size here is a setting a build really works under.
const CONTEXT_TOKENS = 8192;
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

/** A tool-calling model of `userId`'s own at the corpus endpoint, made through the service. */
async function boxModel(root: ServerTestHarness, userId: UserId): Promise<UserConnectionId> {
  const connection = await root.services.connection.create({
    principal: await root.principalFor(userId),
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
  return connection.id;
}

/** Hatch the owner's buddy with `GRANTS` on a model the hatch binds to the buddy role. */
async function hatched(root: ServerTestHarness, caller: Caller): Promise<void> {
  await caller.buddy.hatch({ grants: GRANTS, connectionId: await boxModel(root, root.ownerId) });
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
      author: z.enum(["agent", "owner"]),
      files: z.record(z.string(), z.string()),
    }),
  ),
  blobs: z.array(z.looseObject({ hash: z.string(), createdAt: z.number(), bytes: z.string() })),
  builds: z.array(z.looseObject({ workloadId: typeIdSchema(ID_PREFIX.workload) })),
  logs: z.array(z.looseObject({ id: typeIdSchema(ID_PREFIX.buddyBuildLog) })),
  entries: z.array(z.looseObject({ seq: z.int() })),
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

// The keys a part gained after version 1: the maker's login, and the companion with the rows that came with it.
const PRE_IDENTITY_ABSENT = ["ownerIdentity", "companion", "drafts", "chatEntries", "memories", "reactions", "drawnSheets", "limit", "memoryCalls"] as const;

/** The part as a build from before login identities wrote it: version 1, none of the keys later versions added. */
function preIdentityPart(bytes: Uint8Array): Uint8Array {
  return rewrittenHeader(bytes, (header) => ({
    ...Object.fromEntries(Object.entries(header).filter(([key]) => !(PRE_IDENTITY_ABSENT as readonly string[]).includes(key))),
    schemaVersion: PRE_IDENTITY_VERSION,
  }));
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
  readonly drafts: number;
  readonly chat: number;
  readonly limits: number;
  readonly memories: number;
  readonly memoryCalls: number;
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
    drafts: owned(await db.select({ ownerUserId: buddyDrafts.ownerUserId }).from(buddyDrafts)),
    chat: owned(await db.select({ ownerUserId: buddyChatEntries.ownerUserId }).from(buddyChatEntries)),
    limits: owned(await db.select({ ownerUserId: buddySessionLimits.ownerUserId }).from(buddySessionLimits)),
    memories: owned(await db.select({ ownerUserId: buddyMemories.ownerUserId }).from(buddyMemories)),
    memoryCalls: owned(await db.select({ ownerUserId: buddyMemoryCalls.ownerUserId }).from(buddyMemoryCalls)),
  };
}

const NOTHING: Counts = {
  branches: 0,
  snapshots: 0,
  files: 0,
  blobs: 0,
  builds: 0,
  logs: 0,
  entries: 0,
  drafts: 0,
  chat: 0,
  limits: 0,
  memories: 0,
  memoryCalls: 0,
};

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
    await caller.buddy.installSession({ sessionId: build.id, pin: present(screen.plugin).pin, enable: false });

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
  readonly refusal?: keyof typeof FOREIGN_OWNER_TEXTS;
}

// The sentence a file draws for each way it can name another account, as the import reports it (verbs/portability.ts
// FOREIGN_OWNER_TEXT): a backup belongs to its maker, and this is what the user reads when it is not theirs.
const FOREIGN_OWNER_TEXTS = {
  "id-held": "this familiar was backed up by another account on this server, and a familiar restores only into the account that made it",
  "no-identity":
    "this familiar was backed up by another account, and its file is too old to name the account's sign-in, and a familiar restores only into the account that made it",
  "made-by-sso-account":
    "this familiar was backed up by an account that signs in through single sign-on, and this account signs in with a username, and a familiar restores only into the account that made it",
  "made-by-local-account":
    "this familiar was backed up by an account that signs in with a username, and this account signs in through single sign-on, and a familiar restores only into the account that made it",
  "other-issuer": "this familiar was backed up by an account from another identity provider, and a familiar restores only into the account that made it",
  "issuer-unknown":
    "no identity provider verified this account's single sign-on identity, so this server cannot tell whether this familiar's single sign-on account is yours, and a familiar restores only into the account that made it",
  "other-identity": "this familiar was backed up by an account that signs in as someone else, and a familiar restores only into the account that made it",
} as const;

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
  { label: "another handle", source: { handle: handle("reed") }, target: { handle: handle("rush") }, restores: false, refusal: "other-identity" },
  {
    label: "another SSO subject under the same handle",
    source: { handle: handle("sage"), externalId: subject("sub-sage-1") },
    target: { handle: handle("sage"), externalId: subject("sub-sage-2") },
    restores: false,
    refusal: "other-identity",
  },
  {
    label: "an SSO subject against a local handle of the same text",
    source: { handle: handle("ivy-sso"), externalId: subject("ivy") },
    target: { handle: handle("ivy") },
    restores: false,
    refusal: "made-by-sso-account",
  },
  {
    label: "a local handle against an SSO subject of the same text",
    source: { handle: handle("oak") },
    target: { handle: handle("oak-sso"), externalId: subject("oak") },
    restores: false,
    refusal: "made-by-local-account",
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
  await caller.buddy.hatch({ grants: GRANTS, connectionId: await boxModel(root, account.id) });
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
  const root = construction.use(
    await createAuthModeRoot("oidc", {
      buddyDb,
      startJobs: false,
      ...(ids === undefined ? {} : { ids }),
    }),
  );
  await setBuddyEnabled(root, true);
  // The owner admits the corpus endpoint, as single-user mode does on its own, so a hatch here binds the same model.
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({
    partial: { privateEndpointAllowlist: [new URL(CORPUS_PROVIDER_ENDPOINT).hostname] },
  });
  construction.move();
  return root;
}

test("a backup restores on another box only into the account with the same login: its SSO subject, else its handle", SLOW, async () => {
  using sourceHeld = await freshBuddyDb();
  using targetHeld = await freshBuddyDb();
  await using source = await ssoBox(sourceHeld.db);
  await using target = await ssoBox(targetHeld.db, createSeededIds(FIXTURE_ID_CURSOR));

  for (const { label, source: made, target: restoring, restores, refusal } of IDENTITY_CASES) {
    const backup = await actorBackup(source, made, label);
    const account = await target.actor(restoring);

    expect({ label, ...(await restoreInto({ root: target, buddyDb: targetHeld.db, userId: account.id }, backup)) }).toEqual({
      label,
      ...(restores ? restoredView(backup) : REFUSED),
    });
    // The refusal names the reason, not only its code: a refused restore writes nothing, so a second look costs no rows.
    const again = await buddyPort(target).importFile(account.id, { filename: AGENT_FILE, bytes: backup.files.get(AGENT_FILE) ?? new Uint8Array() });
    const refusalText = refusal === undefined ? "" : FOREIGN_OWNER_TEXTS[refusal];
    // Both halves in the expectation, never an `expect` in a conditional: restored, or refused with the sentence present.
    const shown = again.ok ? "" : again.error;
    expect({ label, restored: again.ok, namesRefusal: refusalText === "" || shown.includes(refusalText) }).toEqual({
      label,
      restored: refusal === undefined,
      namesRefusal: true,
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
  expect(
    await buddyPort(plain.root).importFile(viaNone.userId, {
      filename: AGENT_FILE,
      bytes: viaProvider.files.get(AGENT_FILE) ?? new Uint8Array(),
    }),
  ).toMatchObject({ ok: false, error: expect.stringContaining(FOREIGN_OWNER_TEXTS["issuer-unknown"]) });

  const account = await target.actor({ handle: handle("heron-target"), externalId: heron });
  const accountCaller = await target.internalCallerFor(account.id);
  const otherProvider = (bytes: Uint8Array): Uint8Array =>
    rewrittenHeader(bytes, (header) => ({ ...header, ownerIdentity: { ...loginIdentitySchema.parse(header.ownerIdentity), issuer: OTHER_ISSUER } }));
  expect(await restoreInto({ root: target, buddyDb: targetHeld.db, userId: account.id }, viaProvider, otherProvider)).toEqual(REFUSED);
  expect(
    await buddyPort(target).importFile(account.id, {
      filename: AGENT_FILE,
      bytes: otherProvider(viaProvider.files.get(AGENT_FILE) ?? new Uint8Array()),
    }),
  ).toMatchObject({ ok: false, error: expect.stringContaining(FOREIGN_OWNER_TEXTS["other-issuer"]) });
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
      error: `${BUDDY_OP_CODES.backupForeignOwner}: ${FOREIGN_OWNER_TEXTS["no-identity"]} (${filename})`,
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
  // The old agent part carries no companion, so the restore writes the one an empty hatch form does.
  expect(await source.caller.buddy.companion()).toMatchObject({ temperament: BUDDY_TEMPERAMENT_DEFAULT, pet: BUDDY_PET_DEFAULT });
});

test("a part whose id names another account on this box is that account's, even when it records the restoring account's login", async () => {
  using held = await freshBuddyDb();
  await using source = await box(held.db);
  const { root } = source;
  const maker = await root.actor({ handle: handle("kestrel") });
  const makerCaller = await root.internalCallerFor(maker.id);
  await makerCaller.buddy.hatch({ grants: [], connectionId: await boxModel(root, maker.id) });
  const session = await makerCaller.buddy.startSession({ name: "theirs" });
  const made = sessionFile(await exportedFiles(root, maker.id), session.id);
  // The maker's buddy is gone, so no row the part names is held; the maker's account stays.
  await makerCaller.buddy.delete();
  const account = await root.actor({ handle: handle("merlin") });
  const accountLogin: LoginIdentity = { provider: "local", handle: account.handle };
  const recording = (userId: UserId): Uint8Array => rewrittenHeader(made, (header) => ({ ...header, ownerUserId: userId, ownerIdentity: accountLogin }));

  expect(await buddyPort(root).importFile(account.id, { filename: "collide.json", bytes: recording(maker.id) })).toMatchObject({
    ok: false,
    error: `${BUDDY_OP_CODES.backupForeignOwner}: ${FOREIGN_OWNER_TEXTS["id-held"]} (collide.json)`,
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
      error: `${BUDDY_OP_CODES.disabled}: ${BUDDY_MESSAGES.instanceOff}, so nothing of it was restored (${filename})`,
    });
  }
  expect((await restoreBundle(root, bundle)).failed).toBeGreaterThan(0);
  expect(await agentIdOf(root, root.ownerId)).toBeUndefined();
  expect(await countsOf(held.db, root.ownerId)).toEqual(NOTHING);

  await setBuddyEnabled(root, true);
  expect(await restoreBundle(root, bundle)).toMatchObject({ status: "succeeded", failed: 0 });
  expect((await caller.buddy.listSessions()).map((restored) => restored.id)).toEqual([session.id]);
});

test("a disabled account cannot restore its own backup, and nothing of it is written", async () => {
  using held = await freshBuddyDb();
  await using source = await box(held.db);
  const { root } = source;
  const member = await root.actor();
  const memberCaller = await root.internalCallerFor(member.id);
  await memberCaller.buddy.hatch({ grants: [], ...HATCH_FORM, connectionId: await boxModel(root, member.id) });
  const session = await memberCaller.buddy.startSession({ name: "off" });
  const files = await exportedFiles(root, member.id);
  const before = await countsOf(held.db, member.id);
  await root.services.admin.setEnabled({ principal: await root.principalFor(root.ownerId), userId: member.id, enabled: false });

  // The parts are the account's own, so only the held-standing gate refuses them: a disabled account cannot hold a familiar.
  for (const [filename, bytes] of [
    [AGENT_FILE, files.get(AGENT_FILE) ?? new Uint8Array()],
    [`session-${session.id}.json`, sessionFile(files, session.id)],
  ] as const) {
    expect(await buddyPort(root).importFile(member.id, { filename, bytes })).toMatchObject({
      ok: false,
      error: `${BUDDY_OP_CODES.backupRefused}: only an enabled account can hold a familiar (${filename})`,
    });
  }
  expect(await countsOf(held.db, member.id)).toEqual(before);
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
  expect(nonEmpty([...exported.files.keys()]).filter((path) => path.startsWith(PORTABLE_DIRECTORIES.buddy))).toEqual([]);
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
    [
      "a loop entry no reader accepts",
      { ...part, entries: [{ seq: 1, body: { kind: "nonsense" }, createdAt: 1 }] },
      "loop entry 1 is not a record this version reads",
    ],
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
  expect(stExportReportSchema.parse(await dryRun.json()).left).not.toContainEqual(expect.objectContaining({ kind: "buddy" }));
  const zip = await root.http.request(stProfileExportPath(false));
  expect(zip.status).toBe(200);
  const staged = await extractZip(new Uint8Array(await zip.arrayBuffer()));
  try {
    expect(staged.entries.length).toBeGreaterThan(0);
    expect(nonEmpty(staged.entries).filter((entry) => /buddy|session-/u.test(entry.path))).toEqual([]);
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

// ── the companion and the owner-wide rows ─────────────────────────────────────────────────────────

const DRAFT_GRANTS = [...GRANTS, "settings"] as const satisfies readonly AgentAction[];
const HATCH_FORM = { name: "Pip", temperament: "curious", pet: BUDDY_PET_DEFAULT } as const;
const ENTER_SENDS_OFF = { changes: [{ section: "chat", key: "enterSends", value: false }] };
const SESSION_LIMIT = { tokens: 5000, usd: null };
const KEPT_FACT = { kind: "preference", text: "Prefers dark themes for every plugin." } as const;
const WAITING_FACT = { kind: "project", text: "Is building a weather note plugin." } as const;
const MEMORY_CALL = { tokens: 48, costUsd: 0.01 };

/** A buddy whose companion, drafts, chat record, facts and session all differ from what a bare hatch leaves: hatched
 *  with `form`, fed, given memory, chatted with once, with one settings draft, one kept fact and one waiting, and one
 *  session under a limit with one memory call. */
async function livedIn(
  root: ServerTestHarness,
  caller: Caller,
  db: BuddyDb,
  form: Omit<Parameters<Caller["buddy"]["hatch"]>[0], "connectionId" | "grants"> = HATCH_FORM,
): Promise<BuddyBranchId> {
  await caller.buddy.hatch({ grants: [], ...form, connectionId: await boxModel(root, root.ownerId) });
  await hatched(root, caller);
  await caller.buddy.setGrants({ actions: DRAFT_GRANTS });
  await caller.buddy.setMemoryOn({ on: true });
  await caller.buddy.feed({ food: BUDDY_FOODS[0] });
  await caller.buddy.chat({ text: "Hello." });
  const written = await root.services.buddy.writeDraft({ principal: await root.principalFor(root.ownerId), kind: "settings", value: ENTER_SENDS_OFF });
  expect(written).toMatchObject({ kind: "stored" });
  const session = await caller.buddy.startSession({ name: "limited" });
  await caller.buddy.setLimit({ sessionId: session.id, limit: SESSION_LIMIT });
  const owner = { ownerUserId: root.ownerId, agentUserId: present(await agentIdOf(root, root.ownerId)) };
  const at = root.clock.now();
  const fact = { ...owner, useCount: 0, lastUsedAt: at, createdAt: at };
  await db.insert(buddyMemories).values([
    { ...fact, id: root.idSource.typeId(ID_PREFIX.buddyMemory), ...KEPT_FACT, keptAt: at },
    { ...fact, id: root.idSource.typeId(ID_PREFIX.buddyMemory), ...WAITING_FACT, keptAt: null },
  ]);
  // A memory call names the entry its extraction read (`recordMemoryCall` stamps the newest entry's seq, and no
  // extraction runs on an empty record), so the fixture writes the entry that call names rather than a through-0 no
  // session can produce.
  await db.insert(buddyLoopEntries).values({ ...owner, branchId: session.id, seq: 1, body: { kind: "user", text: "Hello." }, createdAt: at });
  await db.insert(buddyMemoryCalls).values({ ...owner, branchId: session.id, throughSeq: 1, ...MEMORY_CALL, createdAt: at });
  return session.id;
}

type BuddyReads = Caller["buddy"];
type Workspace = NonNullable<Awaited<ReturnType<BuddyReads["budget"]>>["workspace"]>;

/** What the user sees of their buddy outside the workspace files. */
interface OwnerWide {
  readonly companion: Awaited<ReturnType<BuddyReads["companion"]>>;
  readonly drafts: Awaited<ReturnType<BuddyReads["reviewDrafts"]>>;
  readonly chat: Awaited<ReturnType<BuddyReads["chatTranscript"]>>;
  readonly memories: Awaited<ReturnType<BuddyReads["listMemories"]>>;
  readonly limit: Workspace["limit"] | undefined;
  readonly spentTokens: number | undefined;
}

/** What the user sees of their buddy outside the workspace files: its companion, drafts, chat record and facts, and the
 *  session's limit and the tokens spent against it. */
async function ownerWide(caller: Caller, sessionId: BuddyBranchId): Promise<OwnerWide> {
  const { workspace } = await caller.buddy.budget({ sessionId });
  return {
    companion: await caller.buddy.companion(),
    drafts: await caller.buddy.reviewDrafts(),
    chat: await caller.buddy.chatTranscript(),
    memories: await caller.buddy.listMemories(),
    limit: workspace?.limit,
    spentTokens: workspace?.spent.tokens,
  };
}

/** `seen` as a restore into a newly hatched familiar shows it: every fact waits for its user to keep it again (D362). */
function waitingAgain(view: OwnerWide): OwnerWide {
  return { ...view, memories: view.memories.map((memory) => ({ ...memory, kept: false })) };
}

const CHAT_REPLY = "Hello there.";

test(
  "a same-account restore brings back the companion, drafts, chat record, facts waiting for their user, session limit and memory calls, and installs no grant",
  SLOW,
  async () => {
    using replies = finiteReplies("companion-backup", [done(CHAT_REPLY)]);
    using held = await freshBuddyDb();
    await using source = await box(held.db, { replies });
    const { root, caller } = source;
    const sessionId = await livedIn(root, caller, held.db);
    const before = await ownerWide(caller, sessionId);
    const countsBefore = await countsOf(held.db, root.ownerId);
    // The authored state is real: none of it is what a bare hatch writes.
    expect(before).toMatchObject({
      companion: { name: "Pip", temperament: "curious", pet: HATCH_FORM.pet, memoryOn: true, bond: { xp: expect.any(Number) } },
      drafts: { drafts: [{ kind: "settings" }], issues: [] },
      memories: expect.arrayContaining([expect.objectContaining({ ...KEPT_FACT, kept: true }), expect.objectContaining({ ...WAITING_FACT, kept: false })]),
      limit: SESSION_LIMIT,
      spentTokens: MEMORY_CALL.tokens,
    });
    expect(countsBefore).toMatchObject({ drafts: 1, chat: 2, limits: 1, memories: 2, memoryCalls: 1 });
    const bundle = await exportLibrary(root);
    await caller.buddy.delete();
    expect(await countsOf(held.db, root.ownerId)).toEqual(NOTHING);

    expect(await restoreBundle(root, bundle)).toMatchObject({ status: "succeeded", failed: 0 });

    const agent = await agentIdOf(root, root.ownerId);
    expect(await grantsOf(root, agent ?? root.ownerId)).toEqual([]);
    expect(await countsOf(held.db, root.ownerId)).toEqual(countsBefore);
    // The user approves the grants again, as at hatch; the drafts then show as they did. The restore hatched a new
    // familiar, so the kept fact waits for its user again.
    await caller.buddy.setGrants({ actions: DRAFT_GRANTS });
    expect(await ownerWide(caller, sessionId)).toEqual(waitingAgain(before));
    expect(await root.services.buddy.sweepOrphans()).toBe(0);

    // The same files again find every row held: the drafts by their ids, the chat record because the chat area is not empty.
    expect(await restoreBundle(root, bundle)).toMatchObject({ status: "succeeded", failed: 0 });
    expect(await countsOf(held.db, root.ownerId)).toEqual(countsBefore);
    expect(await ownerWide(caller, sessionId)).toEqual(waitingAgain(before));
  },
);

test("on a rebuilt box the same login's restore brings back the companion with its own pet sheet, the drafts, chat and limit", SLOW, async () => {
  using replies = finiteReplies("companion-rebuilt", [done(CHAT_REPLY)]);
  using sourceHeld = await freshBuddyDb();
  using targetHeld = await freshBuddyDb();
  await using source = await box(sourceHeld.db, { replies });
  await using target = await box(targetHeld.db, { ids: createSeededIds(FIXTURE_ID_CURSOR) });
  const { stored } = await seedAsset(source.root, {
    automationDepth: 0,
    principal: await source.root.principalFor(source.root.ownerId),
    // The sheet the hatch wears is the size of the pose grid, the one size a pet sheet may be.
    bytes: makeSizedImageBytes(
      source.root.idSource.typeId(ID_PREFIX.asset),
      BUDDY_OWN_SHEET_GRID.columns * BUDDY_OWN_SHEET_GRID.cellWidth,
      BUDDY_OWN_SHEET_GRID.rows * BUDDY_OWN_SHEET_GRID.cellHeight,
    ),
    kind: "gallery",
    mime: "image/png",
  });
  const sheet = { pack: BUDDY_OWN_PET_PACK, sheetAssetId: stored.assetId } as const;
  const sessionId = await livedIn(source.root, source.caller, sourceHeld.db, { ...HATCH_FORM, pet: sheet });
  const before = await ownerWide(source.caller, sessionId);
  expect(before).toMatchObject({ companion: { pet: sheet } });
  expect(target.root.ownerId).not.toBe(source.root.ownerId);

  expect(await restoreBundle(target.root, await exportLibrary(source.root))).toMatchObject({ status: "succeeded", failed: 0 });

  await target.caller.buddy.setGrants({ actions: DRAFT_GRANTS });
  expect(await ownerWide(target.caller, sessionId)).toEqual(waitingAgain(before));
  expect(await countsOf(targetHeld.db, target.root.ownerId)).toMatchObject({ drafts: 1, chat: 2, limits: 1, memories: 2, memoryCalls: 1 });
  expect(await countsOf(targetHeld.db, source.root.ownerId)).toEqual(NOTHING);
  expect(await target.root.services.buddy.sweepOrphans()).toBe(0);
});

test(
  "another login's files write no companion, draft, chat entry, fact, limit or memory call, and the same files restore for the login that made them",
  SLOW,
  async () => {
    using replies = finiteReplies("companion-foreign", [done(CHAT_REPLY)]);
    using sourceHeld = await freshBuddyDb();
    using targetHeld = await freshBuddyDb();
    await using source = await box(sourceHeld.db, { replies });
    await using target = await box(targetHeld.db, { ids: createSeededIds(FIXTURE_ID_CURSOR), ownerHandle: handle("someone-else") });
    const sessionId = await livedIn(source.root, source.caller, sourceHeld.db);
    const files = await exportedFiles(source.root, source.root.ownerId);
    const parts = [
      [AGENT_FILE, files.get(AGENT_FILE) ?? new Uint8Array()],
      [`session-${sessionId}.json`, sessionFile(files, sessionId)],
    ] as const;
    const port = buddyPort(target.root);

    for (const [filename, bytes] of parts) {
      expect(await port.importFile(target.root.ownerId, { filename, bytes })).toMatchObject({
        ok: false,
        error: expect.stringContaining(BUDDY_OP_CODES.backupForeignOwner),
      });
    }
    expect(await agentIdOf(target.root, target.root.ownerId)).toBeUndefined();
    expect(await countsOf(targetHeld.db, target.root.ownerId)).toEqual(NOTHING);
    expect(await countsOf(targetHeld.db, source.root.ownerId)).toEqual(NOTHING);

    // Positive control: an account on the same box that signs in as the maker restores every row of the same files.
    const maker = await target.root.actor({ handle: (await source.root.principalFor(source.root.ownerId)).handle });
    for (const [filename, bytes] of parts) {
      expect(await port.importFile(maker.id, { filename, bytes })).toMatchObject({ ok: true, created: true });
    }
    expect(await countsOf(targetHeld.db, maker.id)).toMatchObject({ drafts: 1, chat: 2, limits: 1, memories: 2, memoryCalls: 1 });
    expect(await (await target.root.internalCallerFor(maker.id)).buddy.companion()).toMatchObject({ name: "Pip", temperament: "curious" });
  },
);

// The last file version whose agent part carried no packed hatch sheets.
const BEFORE_DRAWN_SHEETS = 4;

test("the sheets the user's hatch runs packed travel in the backup, and a restore lists only those on the restoring account's own images", async () => {
  using held = await freshBuddyDb();
  await using source = await box(held.db);
  const { root, caller } = source;
  const member = await root.actor();
  const image = async (userId: UserId): Promise<AssetId> =>
    (
      await seedAsset(root, {
        automationDepth: 0,
        principal: await root.principalFor(userId),
        bytes: makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)),
        kind: "generated",
        mime: "image/png",
      })
    ).stored.assetId;
  const mine = await image(root.ownerId);
  const second = await image(root.ownerId);
  const theirs = await image(member.id);
  const packedAt = root.clock.now();
  await root.db.insert(buddyDrawnSheets).values({ ownerUserId: root.ownerId, sheetAssetId: mine, number: 1, createdAt: packedAt });
  await root.db.insert(buddyDrawnSheets).values({ ownerUserId: root.ownerId, sheetAssetId: second, number: 2, createdAt: packedAt + 1 });
  await caller.buddy.hatch({ grants: [], ...HATCH_FORM, connectionId: await boxModel(root, root.ownerId) });
  const part = z
    .looseObject({ drawnSheets: z.array(z.strictObject({ assetId: typeIdSchema(ID_PREFIX.asset), createdAt: z.int() })) })
    .parse(JSON.parse(new TextDecoder().decode(present((await exportedFiles(root, root.ownerId)).get(AGENT_FILE)))));
  // Newest first, as the picker reads them.
  expect(part.drawnSheets).toStrictEqual([
    { assetId: second, createdAt: packedAt + 1 },
    { assetId: mine, createdAt: packedAt },
  ]);

  // The box loses the list; the file names the user's own sheet and another user's image.
  await caller.buddy.delete();
  await root.db.delete(buddyDrawnSheets).where(eq(buddyDrawnSheets.ownerUserId, root.ownerId));
  // The sheets belong to the version that brought them: the version before it carrying them is refused.
  expect(
    await buddyPort(root).importFile(root.ownerId, { filename: AGENT_FILE, bytes: bytesOfWire({ ...part, schemaVersion: BEFORE_DRAWN_SHEETS }) }),
  ).toMatchObject({ ok: false, error: expect.stringContaining("do not match") });
  const bytes = bytesOfWire({ ...part, drawnSheets: [...part.drawnSheets, { assetId: theirs, createdAt: packedAt }] });
  expect(await buddyPort(root).importFile(root.ownerId, { filename: AGENT_FILE, bytes })).toMatchObject({ ok: true, created: true });
  // Restored oldest first, so each keeps the place it was made in and the numbering ascends by age.
  await expect(caller.buddy.drawnPets()).resolves.toStrictEqual([
    { pack: BUDDY_OWN_PET_PACK, sheetAssetId: second, number: 2 },
    { pack: BUDDY_OWN_PET_PACK, sheetAssetId: mine, number: 1 },
  ]);
  // A held buddy and an unlisted sheet: the part's sheets are the whole of what the second restore creates.
  await root.db.delete(buddyDrawnSheets).where(eq(buddyDrawnSheets.ownerUserId, root.ownerId));
  expect(await buddyPort(root).importFile(root.ownerId, { filename: AGENT_FILE, bytes })).toMatchObject({ ok: true, created: true });
  await expect(caller.buddy.drawnPets()).resolves.toStrictEqual([
    { pack: BUDDY_OWN_PET_PACK, sheetAssetId: second, number: 2 },
    { pack: BUDDY_OWN_PET_PACK, sheetAssetId: mine, number: 1 },
  ]);
  // Listing a sheet dresses nothing and grants nothing: the companion keeps the pet the part carries.
  await expect(caller.buddy.companion()).resolves.toMatchObject({ pet: HATCH_FORM.pet });
  expect(await grantsOf(root, present(await agentIdOf(root, root.ownerId)))).toStrictEqual([]);
  await expect((await root.internalCallerFor(member.id)).buddy.drawnPets()).resolves.toStrictEqual([]);
});

test("a held buddy's restored reaction line counts as a creation, with and without a context size in the file", async () => {
  using held = await freshBuddyDb();
  await using source = await box(held.db);
  const { root, caller } = source;
  await caller.buddy.hatch({ grants: [], ...HATCH_FORM, connectionId: await boxModel(root, root.ownerId) });
  const part = agentWireOf(present((await exportedFiles(root, root.ownerId)).get(AGENT_FILE)));
  const restore = async (contextTokens: unknown, line: string): Promise<unknown> =>
    await buddyPort(root).importFile(root.ownerId, {
      filename: AGENT_FILE,
      bytes: bytesOfWire({
        ...part,
        contextTokens,
        reactions: [{ eventKey: line, event: BUDDY_EVENTS[0], line, source: BUDDY_REACTION_SOURCES[0], at: root.clock.now() }],
      }),
    });
  const sized = { value: 100_000, updatedAt: root.clock.now() };

  // With no context size in the file, the reaction line alone is the creation.
  expect(await restore(null, "Back at the desk.")).toMatchObject({ ok: true, created: true });
  // A size the box does not hold yet is a creation too; the same size again is not its own, so the second line is.
  expect(await restore(sized, "Back at noon.")).toMatchObject({ ok: true, created: true });
  expect(await restore(sized, "Back again.")).toMatchObject({ ok: true, created: true });
  expect((await caller.buddy.companion()).reactions.map((reaction) => reaction.line).toSorted()).toStrictEqual(
    ["Back again.", "Back at noon.", "Back at the desk."].toSorted(),
  );
});

test("an export fails loudly on a stored body no JSON reads, naming the row", async () => {
  using replies = finiteReplies("export-damaged", [done(CHAT_REPLY)]);
  using held = await freshBuddyDb();
  await using source = await box(held.db, { replies });
  const { root, caller } = source;
  const session = await livedIn(root, caller, held.db);
  const [draft] = await held.db.select().from(buddyDrafts);
  const [chatEntry] = await held.db.select().from(buddyChatEntries);
  const [loopEntry] = await held.db.select().from(buddyLoopEntries).where(eq(buddyLoopEntries.branchId, session));
  if (draft === undefined || chatEntry === undefined || loopEntry === undefined) {
    throw new Error("the lived-in fixture wrote no row to damage");
  }
  const damaged = new UnreadableJsonText("{not json");

  await held.db.update(buddyDrafts).set({ value: damaged }).where(eq(buddyDrafts.id, draft.id));
  await expect(exportedFiles(root, root.ownerId)).rejects.toThrow(`draft ${draft.id} holds text that is not JSON`);
  await held.db.update(buddyDrafts).set({ value: draft.value }).where(eq(buddyDrafts.id, draft.id));

  await held.db.update(buddyChatEntries).set({ body: damaged }).where(eq(buddyChatEntries.seq, chatEntry.seq));
  await expect(exportedFiles(root, root.ownerId)).rejects.toThrow(`chat entry ${String(chatEntry.seq)} holds text that is not JSON`);
  await held.db.update(buddyChatEntries).set({ body: chatEntry.body }).where(eq(buddyChatEntries.seq, chatEntry.seq));

  await held.db
    .update(buddyLoopEntries)
    .set({ body: damaged })
    .where(and(eq(buddyLoopEntries.branchId, session), eq(buddyLoopEntries.seq, loopEntry.seq)));
  await expect(exportedFiles(root, root.ownerId)).rejects.toThrow(`loop entry ${String(loopEntry.seq)} of ${session} holds text that is not JSON`);
  await held.db
    .update(buddyLoopEntries)
    .set({ body: loopEntry.body })
    .where(and(eq(buddyLoopEntries.branchId, session), eq(buddyLoopEntries.seq, loopEntry.seq)));

  // Repaired, both parts export again.
  expect((await exportedFiles(root, root.ownerId)).size).toBe(2);
});

// The agent part as its file spells it. Only the keys a case changes are named; the rest rides along as the export wrote it.
const agentWireSchema = z.looseObject({
  companion: z.looseObject({ pet: z.json(), stats: z.record(z.string(), z.number()) }),
  drafts: z.array(z.looseObject({ id: typeIdSchema(ID_PREFIX.buddyDraft), value: z.json() })),
  chatEntries: z.array(z.looseObject({ seq: z.int(), body: z.json() })),
  memories: z.array(z.looseObject({ id: typeIdSchema(ID_PREFIX.buddyMemory), text: z.string() })),
});
type AgentWire = z.infer<typeof agentWireSchema>;

function agentWireOf(bytes: Uint8Array): AgentWire {
  return agentWireSchema.parse(JSON.parse(new TextDecoder().decode(bytes)));
}

/** The pet the owner's companion row names, as stored. */
async function storedPet(root: ServerTestHarness, userId: UserId): Promise<unknown> {
  const agent = await agentIdOf(root, userId);
  return (
    await root.db
      .select({ pack: buddies.petPack, creature: buddies.petCreature, sheet: buddies.petSheetAssetId })
      .from(buddies)
      .where(eq(buddies.agentUserId, agent ?? userId))
  ).at(0);
}

test("a restored pet sheet another account owns, or one that is not the pose grid's size, is never worn: the companion takes the default pet", async () => {
  using held = await freshBuddyDb();
  await using source = await box(held.db);
  const { root, caller } = source;
  const member = await root.actor();
  const image = async (userId: UserId, bytes: Uint8Array): Promise<AssetId> =>
    (
      await seedAsset(root, {
        automationDepth: 0,
        principal: await root.principalFor(userId),
        bytes,
        kind: "gallery",
        mime: "image/png",
      })
    ).stored.assetId;
  const gridSheet = (): Uint8Array =>
    makeSizedImageBytes(
      root.idSource.typeId(ID_PREFIX.asset),
      BUDDY_OWN_SHEET_GRID.columns * BUDDY_OWN_SHEET_GRID.cellWidth,
      BUDDY_OWN_SHEET_GRID.rows * BUDDY_OWN_SHEET_GRID.cellHeight,
    );
  const theirs = await image(member.id, gridSheet());
  const mine = await image(root.ownerId, gridSheet());
  const tooSmall = await image(root.ownerId, makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
  await caller.buddy.hatch({ grants: [], ...HATCH_FORM, connectionId: await boxModel(root, root.ownerId) });
  const part = agentWireOf(present((await exportedFiles(root, root.ownerId)).get(AGENT_FILE)));
  const wearing = (assetId: AssetId): Uint8Array =>
    bytesOfWire({ ...part, companion: { ...part.companion, pet: { pack: BUDDY_OWN_PET_PACK, sheetAssetId: assetId } } });

  await caller.buddy.delete();
  expect(await buddyPort(root).importFile(root.ownerId, { filename: AGENT_FILE, bytes: wearing(theirs) })).toMatchObject({ ok: true, created: true });
  expect(await storedPet(root, root.ownerId)).toEqual({ pack: BUDDY_PET_DEFAULT.pack, creature: BUDDY_PET_DEFAULT.creature, sheet: null });
  expect(await caller.buddy.companion()).toMatchObject({ name: "Pip", pet: BUDDY_PET_DEFAULT });

  // The restoring account's own picture of another size would play broken frames: the default pet too.
  await caller.buddy.delete();
  expect(await buddyPort(root).importFile(root.ownerId, { filename: AGENT_FILE, bytes: wearing(tooSmall) })).toMatchObject({ ok: true, created: true });
  expect(await storedPet(root, root.ownerId)).toEqual({ pack: BUDDY_PET_DEFAULT.pack, creature: BUDDY_PET_DEFAULT.creature, sheet: null });

  // Positive control: a sheet the restoring account owns, at the grid's size, is worn.
  await caller.buddy.delete();
  expect(await buddyPort(root).importFile(root.ownerId, { filename: AGENT_FILE, bytes: wearing(mine) })).toMatchObject({ ok: true, created: true });
  expect(await storedPet(root, root.ownerId)).toEqual({ pack: BUDDY_OWN_PET_PACK, creature: null, sheet: mine });
});

test("an agent part whose companion, draft, chat record or version is malformed is refused by name and writes nothing", SLOW, async () => {
  using replies = finiteReplies("companion-malformed", [done(CHAT_REPLY)]);
  using held = await freshBuddyDb();
  await using source = await box(held.db, { replies });
  const { root, caller } = source;
  await livedIn(root, caller, held.db);
  const original = present((await exportedFiles(root, root.ownerId)).get(AGENT_FILE));
  const part = agentWireOf(original);
  const draft = firstOf(part.drafts, "draft");
  const entry = firstOf(part.chatEntries, "chat entry");
  const fact = firstOf(part.memories, "fact");
  // A member's draft under the id the part carries: the part then names a row another account holds.
  const member = await root.actor();
  const memberCaller = await root.internalCallerFor(member.id);
  await memberCaller.buddy.hatch({ grants: DRAFT_GRANTS, connectionId: await boxModel(root, member.id) });
  await caller.buddy.delete();
  const unhatched = await buddyHeld(root, root.ownerId);
  const memberWritten = await root.services.buddy.writeDraft({ principal: await root.principalFor(member.id), kind: "settings", value: ENTER_SENDS_OFF });
  if (memberWritten.kind !== "stored") {
    throw new Error(`the member's draft was refused: ${memberWritten.issues.join("; ")}`);
  }
  const memberDraft = memberWritten.draftId;
  // And a fact of the member's under another id the part could name.
  const memberFact = root.idSource.typeId(ID_PREFIX.buddyMemory);
  const now = root.clock.now();
  await held.db.insert(buddyMemories).values({
    id: memberFact,
    ownerUserId: member.id,
    agentUserId: present(await agentIdOf(root, member.id)),
    ...KEPT_FACT,
    useCount: 0,
    lastUsedAt: now,
    keptAt: now,
    createdAt: now,
  });

  const cases = [
    [
      "a draft its kind's parse refuses",
      { ...part, drafts: [{ ...draft, value: { changes: [{ section: "chat", key: "runCardScripts", value: true }] } }] },
      `${BUDDY_OP_CODES.backupRefused}: ${draft.id}: ${BUDDY_REFUSAL_SUBJECT} may not propose chat.runCardScripts`,
    ],
    [
      "a draft its kind's parse refuses two changes",
      {
        ...part,
        drafts: [
          {
            ...draft,
            value: {
              changes: [
                { section: "chat", key: "runCardScripts", value: true },
                { section: "chat", key: "runCardScripts", value: false },
              ],
            },
          },
        ],
      },
      `${draft.id}: ${BUDDY_REFUSAL_SUBJECT} may not propose chat.runCardScripts; ${draft.id}: ${BUDDY_REFUSAL_SUBJECT} may not propose chat.runCardScripts`,
    ],
    ["one draft twice", { ...part, drafts: [draft, draft] }, `draft ${draft.id} appears twice`],
    ["a chat entry no reader accepts", { ...part, chatEntries: [{ ...entry, body: { kind: "nonsense" } }] }, `chat entry ${String(entry.seq)} is not a record`],
    ["one chat entry twice", { ...part, chatEntries: [entry, entry] }, `chat entry ${String(entry.seq)} appears twice`],
    ["a draft id another account holds", { ...part, drafts: [{ ...draft, id: memberDraft }] }, "another account"],
    ["a stat past its ceiling", { ...part, companion: { ...part.companion, stats: { ...part.companion.stats, lore: BUDDY_STAT_MAX + 1 } } }, "do not match"],
    ["a companion in a part of the version before it", { ...part, schemaVersion: 2 }, "do not match"],
    ["a fact id another account holds", { ...part, memories: [{ ...fact, id: memberFact }] }, "another account"],
    ["one fact twice", { ...part, memories: [fact, fact] }, `fact ${fact.id} appears twice`],
    [
      "two facts of the same kind and text",
      { ...part, memories: [...part.memories, { ...fact, id: root.idSource.typeId(ID_PREFIX.buddyMemory) }] },
      "repeats another fact's kind and text",
    ],
    ["a fact past the length an extraction keeps", { ...part, memories: [{ ...fact, text: "a".repeat(BUDDY_MEMORY_TEXT_MAX + 1) }] }, "do not match"],
  ] as const;
  for (const [label, forged, reason] of cases) {
    const outcome = await buddyPort(root).importFile(root.ownerId, { filename: "forged.json", bytes: bytesOfWire(forged) });
    expect({ label, outcome }).toMatchObject({ outcome: { ok: false, error: expect.stringContaining(reason) } });
    expect({ label, counts: await countsOf(held.db, root.ownerId) }).toEqual({ label, counts: NOTHING });
    expect({ label, held: await buddyHeld(root, root.ownerId) }).toEqual({ label, held: unhatched });
  }
  // Positive control: the part as exported restores whole.
  expect(await buddyPort(root).importFile(root.ownerId, { filename: AGENT_FILE, bytes: original })).toMatchObject({ ok: true, created: true });
  expect(await countsOf(held.db, root.ownerId)).toMatchObject({ drafts: 1, chat: 2, memories: 2 });
});

test("a session part whose limit the limit door refuses, or whose memory calls its record cannot hold, is refused whole", async () => {
  using held = await freshBuddyDb();
  await using source = await box(held.db);
  const { root, caller } = source;
  await hatched(root, caller);
  const session = await caller.buddy.startSession({ name: "capped" });
  await caller.buddy.setLimit({ sessionId: session.id, limit: SESSION_LIMIT });
  const part = wireOf(sessionFile(await exportedFiles(root, root.ownerId), session.id));
  await caller.buddy.delete();

  const call = { throughSeq: 0, tokens: 48, costUsd: 0.01, createdAt: 1 };
  const cases = [
    ["a limit of no tokens", { ...part, limit: { value: { tokens: 0, usd: null }, updatedAt: 1 } }, "do not match"],
    ["one memory call twice", { ...part, memoryCalls: [call, call] }, "memory call through entry 0 appears twice"],
    ["a memory call past the record", { ...part, memoryCalls: [{ ...call, throughSeq: 1 }] }, "memory call through entry 1 reads past the session's record"],
    // Entry 2 is in the record's range but no entry of the file answers it: a forged gap, which the rule refuses too.
    [
      "a memory call no entry answers",
      {
        ...part,
        entries: [
          { seq: 1, body: { kind: "user", text: "Hi." }, createdAt: 1 },
          { seq: 3, body: { kind: "user", text: "Hi." }, createdAt: 1 },
        ],
        memoryCalls: [{ ...call, throughSeq: 2 }],
      },
      "memory call through entry 2 names no entry the session holds",
    ],
    ["a negative spend", { ...part, memoryCalls: [{ ...call, tokens: -1 }] }, "do not match"],
  ] as const;
  for (const [label, forged, reason] of cases) {
    const outcome = await buddyPort(root).importFile(root.ownerId, { filename: "forged.json", bytes: bytesOfWire(forged) });
    expect({ label, outcome }).toMatchObject({ outcome: { ok: false, error: expect.stringContaining(reason) } });
    expect({ label, counts: await countsOf(held.db, root.ownerId) }).toEqual({ label, counts: NOTHING });
  }

  // Positive control: the part as exported restores its limit.
  expect(await buddyPort(root).importFile(root.ownerId, { filename: "good.json", bytes: bytesOfWire(part) })).toMatchObject({ ok: true, created: true });
  expect(await caller.buddy.budget({ sessionId: session.id })).toMatchObject({ workspace: { limit: SESSION_LIMIT } });
});

// A credential canary in the GitHub token shape, built from pieces so no whole token sits in the source.
const CANARY = ["ghp", "_", "Zx9", "Qw8".repeat(8)].join("");

test("a restored fact passes the extraction's redaction again: a credential never lands, and a part made under the familiar the account holds keeps its consent", async () => {
  using held = await freshBuddyDb();
  await using source = await box(held.db);
  const { root, caller } = source;
  await caller.buddy.hatch({ grants: [], ...HATCH_FORM, connectionId: await boxModel(root, root.ownerId) });
  const part = agentWireOf(present((await exportedFiles(root, root.ownerId)).get(AGENT_FILE)));
  const fact = (kind: string, text: string, keptAt: number | null): Record<string, unknown> => ({
    id: root.idSource.typeId(ID_PREFIX.buddyMemory),
    kind,
    text,
    useCount: 2,
    lastUsedAt: root.clock.now(),
    keptAt,
    createdAt: root.clock.now(),
  });
  const memories = [
    fact("project", `Deploys with the key ${CANARY} on Fridays.`, root.clock.now()),
    fact("user", CANARY, root.clock.now()),
    fact(KEPT_FACT.kind, KEPT_FACT.text, root.clock.now()),
    fact(WAITING_FACT.kind, WAITING_FACT.text, null),
  ];

  expect(await buddyPort(root).importFile(root.ownerId, { filename: AGENT_FILE, bytes: bytesOfWire({ ...part, memories }) })).toMatchObject({
    ok: true,
    created: true,
  });

  const listed = await caller.buddy.listMemories();
  expect(JSON.stringify(listed)).not.toContain(CANARY);
  expect(listed.map(({ kind, text, kept, useCount }) => ({ kind, text, kept, useCount }))).toStrictEqual(
    expect.arrayContaining([
      { kind: "project", text: `Deploys with the key ${SECRET_SHAPE_MARKER} on Fridays.`, kept: true, useCount: 2 },
      // Positive control: a fact with no credential lands as the file spells it, kept or waiting as it was.
      { ...KEPT_FACT, kept: true, useCount: 2 },
      { ...WAITING_FACT, kept: false, useCount: 2 },
    ]),
  );
  // The fact that was nothing but the credential is dropped, not kept as a bare marker.
  expect(listed).toHaveLength(3);
});

/** The personality line the owner's companion row holds, as stored. */
async function storedPersonality(root: ServerTestHarness): Promise<string | null | undefined> {
  const agent = await agentIdOf(root, root.ownerId);
  return (
    await root.db
      .select({ personality: buddies.personality })
      .from(buddies)
      .where(eq(buddies.agentUserId, agent ?? root.ownerId))
  ).at(0)?.personality;
}

test("a restored personality line is cleaned again: one line, no credential; a part from before souls restores none", async () => {
  using held = await freshBuddyDb();
  await using source = await box(held.db);
  const { root, caller } = source;
  await caller.buddy.hatch({ grants: [], ...HATCH_FORM, connectionId: await boxModel(root, root.ownerId) });
  const part = agentWireOf(present((await exportedFiles(root, root.ownerId)).get(AGENT_FILE)));
  const restore = async (companion: Record<string, unknown>): Promise<string | null | undefined> => {
    await caller.buddy.delete();
    expect(await buddyPort(root).importFile(root.ownerId, { filename: AGENT_FILE, bytes: bytesOfWire({ ...part, companion }) })).toMatchObject({ ok: true });
    return await storedPersonality(root);
  };

  expect(await restore({ ...part.companion, personality: `Hums while it works.\nKeeps ${CANARY} handy.` })).toBe(
    `Hums while it works. Keeps ${SECRET_SHAPE_MARKER} handy.`,
  );
  // Positive control: a clean line lands as the file spells it.
  expect(await restore({ ...part.companion, personality: "Hums while it works." })).toBe("Hums while it works.");
  const { personality: _gone, ...older } = part.companion;
  expect(await restore(older)).toBeNull();
});

const reactionWireSchema = z.looseObject({ reactions: z.array(z.looseObject({ eventKey: z.string(), line: z.string() })) });

test("a restored reaction line is cleaned like a fresh one: a model line loses its asterisks, any line its breaks and credentials, and a line that cleans to nothing is dropped", async () => {
  using held = await freshBuddyDb();
  await using source = await box(held.db);
  const { root, caller } = source;
  await caller.buddy.hatch({ grants: [], ...HATCH_FORM, connectionId: await boxModel(root, root.ownerId) });
  await caller.buddy.feed({ food: BUDDY_FOODS[0] });
  const part = agentWireOf(present((await exportedFiles(root, root.ownerId)).get(AGENT_FILE)));
  const [said] = reactionWireSchema.parse(part).reactions;
  const restore = async (lines: readonly { readonly line: string; readonly source: BuddyReactionSource }[]): Promise<readonly string[]> => {
    await caller.buddy.delete();
    const reactions = lines.map((entry, index) => ({ ...present(said), eventKey: `restored-${String(index)}`, ...entry }));
    expect(await buddyPort(root).importFile(root.ownerId, { filename: AGENT_FILE, bytes: bytesOfWire({ ...part, reactions }) })).toMatchObject({ ok: true });
    return (await caller.buddy.companion()).reactions.map((reaction) => reaction.line).toSorted();
  };

  expect(
    await restore([
      { line: `*waves* Hums.\nKeeps ${CANARY} handy.`, source: "model" },
      { line: "**", source: "model" },
      { line: `Pool\nline ${CANARY}.`, source: "pool" },
      // Positive control: a pool line as the pool wrote it, action marks and all, lands as the file spells it.
      { line: "*does a happy little hop* More of that, please.", source: "pool" },
    ]),
  ).toStrictEqual(
    [`waves Hums. Keeps ${SECRET_SHAPE_MARKER} handy.`, `Pool line ${SECRET_SHAPE_MARKER}.`, "*does a happy little hop* More of that, please."].toSorted(),
  );
});

// ── what a restore reports and writes ─────────────────────────────────────────────────────────────

test(
  "a restore of the agent part reports created only for what it wrote: nothing new reads false, and the context size, a draft, the chat record or a fact alone reads true",
  SLOW,
  async () => {
    using replies = finiteReplies("created", [done(CHAT_REPLY)]);
    using held = await freshBuddyDb();
    await using source = await box(held.db, { replies });
    const { root, caller } = source;
    const port = buddyPort(root);
    const agentFile = async (): Promise<{ readonly filename: string; readonly bytes: Uint8Array }> => ({
      filename: AGENT_FILE,
      bytes: present((await exportedFiles(root, root.ownerId)).get(AGENT_FILE)),
    });
    await hatched(root, caller);
    // A bare hatch holds no context size, draft, chat entry or fact: its own part has nothing to write.
    expect(await port.importFile(root.ownerId, await agentFile())).toMatchObject({ ok: true, created: false });

    await caller.buddy.setContextSize({ tokens: CONTEXT_TOKENS });
    await caller.buddy.setGrants({ actions: DRAFT_GRANTS });
    await caller.buddy.chat({ text: "Hello." });
    expect(await root.services.buddy.writeDraft({ principal: await root.principalFor(root.ownerId), kind: "settings", value: ENTER_SENDS_OFF })).toMatchObject({
      kind: "stored",
    });
    const agent = present(await agentIdOf(root, root.ownerId));
    const at = root.clock.now();
    await held.db.insert(buddyMemories).values({
      id: root.idSource.typeId(ID_PREFIX.buddyMemory),
      ownerUserId: root.ownerId,
      agentUserId: agent,
      ...KEPT_FACT,
      useCount: 0,
      lastUsedAt: at,
      keptAt: at,
      createdAt: at,
    });
    const full = await agentFile();
    const countsBefore = await countsOf(held.db, root.ownerId);
    expect(countsBefore).toMatchObject({ drafts: 1, chat: 2, memories: 1 });

    // Every row the file carries is held, so the same file writes nothing.
    expect(await port.importFile(root.ownerId, full)).toMatchObject({ ok: true, created: false });

    const removals: readonly (readonly [string, () => Promise<unknown>])[] = [
      ["the context size", (): Promise<unknown> => root.db.delete(buddySettings).where(eq(buddySettings.agentUserId, agent))],
      ["a draft", (): Promise<unknown> => held.db.delete(buddyDrafts).where(eq(buddyDrafts.ownerUserId, root.ownerId))],
      ["the chat record", (): Promise<unknown> => held.db.delete(buddyChatEntries).where(eq(buddyChatEntries.ownerUserId, root.ownerId))],
      ["a fact", (): Promise<unknown> => held.db.delete(buddyMemories).where(eq(buddyMemories.ownerUserId, root.ownerId))],
    ];
    for (const [label, remove] of removals) {
      await remove();
      expect({ label, outcome: await port.importFile(root.ownerId, full) }).toMatchObject({ outcome: { ok: true, created: true } });
      expect({ label, outcome: await port.importFile(root.ownerId, full) }).toMatchObject({ outcome: { ok: true, created: false } });
      expect({ label, counts: await countsOf(held.db, root.ownerId) }).toEqual({ label, counts: countsBefore });
    }
  },
);

test("a session part the owner already holds restores nothing and reports no creation", async () => {
  using held = await freshBuddyDb();
  await using source = await box(held.db);
  const { root, caller } = source;
  await hatched(root, caller);
  const session = await caller.buddy.startSession({ name: "held" });
  const file = { filename: `session-${session.id}.json`, bytes: sessionFile(await exportedFiles(root, root.ownerId), session.id) };
  const countsBefore = await countsOf(held.db, root.ownerId);

  expect(await buddyPort(root).importFile(root.ownerId, file)).toMatchObject({ ok: true, created: false });

  expect(await countsOf(held.db, root.ownerId)).toEqual(countsBefore);
});

test("the same session restored again and again lands under a name of its own each time, and a name at the limit stays within it", async () => {
  using held = await freshBuddyDb();
  await using source = await box(held.db);
  const { root, caller } = source;
  await hatched(root, caller);
  const session = await caller.buddy.startSession({ name: "n".repeat(BUDDY_SESSION_NAME_MAX) });
  const part = wireOf(sessionFile(await exportedFiles(root, root.ownerId), session.id));

  // Each copy names a branch of its own, so it is a new session; the snapshots it shares are held already.
  for (let copy = 0; copy < 3; copy += 1) {
    const bytes = bytesOfWire({ ...part, branch: { ...part.branch, id: root.idSource.typeId(ID_PREFIX.buddyBranch) } });
    expect(await buddyPort(root).importFile(root.ownerId, { filename: "again.json", bytes })).toMatchObject({ ok: true, created: true });
  }

  const names = (await caller.buddy.listSessions()).map((listed) => listed.name);
  // Each copy takes the next free suffix, clipped so the whole name stays within the limit.
  const restoredNames = [1, 2, 3].map((attempt) => {
    const suffix = ` (restored${attempt === 1 ? "" : ` ${String(attempt)}`})`;
    return `${"n".repeat(BUDDY_SESSION_NAME_MAX - suffix.length)}${suffix}`;
  });
  expect(names.toSorted()).toEqual([...restoredNames, "n".repeat(BUDDY_SESSION_NAME_MAX)].toSorted());
});

test("a snapshot the user authored keeps its author through a backup, and the buddy's snapshots stay the buddy's", SLOW, async () => {
  using held = await freshBuddyDb();
  await using source = await box(held.db);
  const { root, caller } = source;
  await hatched(root, caller);
  await caller.buddy.setGrants({ actions: [...GRANTS, "propose", "settings"] });
  const session = await caller.buddy.startSession({ name: "approved" });
  const principal = await root.principalFor(root.ownerId);
  const written = await root.services.buddy.runWorkbench({
    principal,
    sessionId: session.id,
    script: `printf '%s' '${JSON.stringify(ENTER_SENDS_OFF)}' > /work/${BUDDY_SETTINGS_PROPOSAL_PATH}`,
  });
  expect(written).toMatchObject({ kind: "finished", exitCode: 0 });
  const screen = await caller.buddy.reviewSession({ sessionId: session.id });
  await caller.buddy.applyProposals({ sessionId: session.id, pin: screen.pin, items: [BUDDY_SETTINGS_PROPOSAL_PATH], timeZone: UTC_TIME_ZONE });
  const file = { filename: `session-${session.id}.json`, bytes: sessionFile(await exportedFiles(root, root.ownerId), session.id) };

  // The session starts from the user's own seed, the run is the buddy's, and the approval is the user's again.
  const part = wireOf(file.bytes);
  expect(part.snapshots.at(-1)?.id).toBe(part.branch.headSnapshotId);
  expect(part.snapshots.map((snapshot) => snapshot.author)).toStrictEqual(["owner", "agent", "owner"]);

  await caller.buddy.deleteSession({ sessionId: session.id });
  expect(await buddyPort(root).importFile(root.ownerId, file)).toMatchObject({ ok: true, created: true });

  const agent = present(await agentIdOf(root, root.ownerId));
  const stored = await held.db
    .select({ id: buddySnapshots.id, author: buddySnapshots.authorUserId })
    .from(buddySnapshots)
    .where(eq(buddySnapshots.ownerUserId, root.ownerId));
  const authors = [root.ownerId, agent, root.ownerId];
  expect(Object.fromEntries(stored.map((row) => [row.id, row.author]))).toEqual(
    Object.fromEntries(part.snapshots.map((snapshot, index) => [snapshot.id, authors[index]])),
  );
});

test(
  "a part that repeats a snapshot, blob, log, build or loop entry, or lacks a blob or the installed snapshot it names, is refused whole; a memory call within the record restores",
  SLOW,
  async () => {
    using replies = finiteReplies("repeats", [writeFile("a.txt", "x"), bash("echo mine"), done("Done.")]);
    using held = await freshBuddyDb();
    await using source = await box(held.db, { replies });
    const { root, caller } = source;
    await hatched(root, caller);
    const session = await caller.buddy.startSession({ name: "built" });
    builtResult(await runBuild(root, await root.principalFor(root.ownerId), { sessionId: session.id, text: "Write a file." }));
    const part = wireOf(sessionFile(await exportedFiles(root, root.ownerId), session.id));
    await caller.buddy.delete();
    const unhatched = await buddyHeld(root, root.ownerId);
    const [snapshot, blob, build, log, entry] = [
      firstOf(part.snapshots, "snapshot"),
      firstOf(part.blobs, "blob"),
      firstOf(part.builds, "build"),
      firstOf(part.logs, "log"),
      firstOf(part.entries, "entry"),
    ];
    const cases = [
      ["a snapshot twice", { ...part, snapshots: [...part.snapshots, snapshot] }],
      ["an installed snapshot the file lacks", { ...part, branch: { ...part.branch, installedSnapshotId: root.idSource.typeId(ID_PREFIX.buddySnapshot) } }],
      ["a blob twice", { ...part, blobs: [...part.blobs, blob] }],
      ["no blob for a file a snapshot names", { ...part, blobs: [] }],
      ["a log twice", { ...part, logs: [...part.logs, log] }],
      ["a build twice", { ...part, builds: [...part.builds, { ...build, ordinal: 1 }] }],
      ["a loop entry twice", { ...part, entries: [...part.entries, entry] }],
    ] as const;
    for (const [label, forged] of cases) {
      const outcome = await buddyPort(root).importFile(root.ownerId, { filename: "forged.json", bytes: bytesOfWire(forged) });
      expect({ label, outcome }).toMatchObject({ outcome: { ok: false, error: expect.stringContaining(`${BUDDY_OP_CODES.backupRefused}: `) } });
      expect({ label, counts: await countsOf(held.db, root.ownerId) }).toEqual({ label, counts: NOTHING });
      expect({ label, held: await buddyHeld(root, root.ownerId) }).toEqual({ label, held: unhatched });
    }

    // A memory call names the last entry its extraction read, so one at the record's end is whole.
    const through = Math.max(...part.entries.map((recorded) => recorded.seq));
    const memoryCalls = [{ throughSeq: through, tokens: MEMORY_CALL.tokens, costUsd: MEMORY_CALL.costUsd, createdAt: 1 }];
    expect(await buddyPort(root).importFile(root.ownerId, { filename: "calls.json", bytes: bytesOfWire({ ...part, memoryCalls }) })).toMatchObject({
      ok: true,
      created: true,
    });
    expect(await countsOf(held.db, root.ownerId)).toMatchObject({ memoryCalls: 1, builds: 1, logs: 1 });
  },
);

test("a restore leaves a build and a log the owner already holds under their ids as they are", SLOW, async () => {
  using replies = finiteReplies("held-rows", [bash("echo mine"), done("Done.")]);
  using held = await freshBuddyDb();
  await using source = await box(held.db, { replies });
  const { root, caller } = source;
  await hatched(root, caller);
  const session = await caller.buddy.startSession({ name: "built" });
  builtResult(await runBuild(root, await root.principalFor(root.ownerId), { sessionId: session.id, text: "Echo." }));
  const file = { filename: `session-${session.id}.json`, bytes: sessionFile(await exportedFiles(root, root.ownerId), session.id) };
  const countsBefore = await countsOf(held.db, root.ownerId);
  expect(countsBefore).toMatchObject({ builds: 1, logs: 1 });

  // The build and its log move to another session of the owner's, then the session they came from goes.
  const other = await caller.buddy.startSession({ name: "other" });
  await held.db.update(buddyBuilds).set({ branchId: other.id }).where(eq(buddyBuilds.ownerUserId, root.ownerId));
  await held.db.update(buddyBuildLogs).set({ branchId: other.id }).where(eq(buddyBuildLogs.ownerUserId, root.ownerId));
  await caller.buddy.deleteSession({ sessionId: session.id });
  expect(await countsOf(held.db, root.ownerId)).toMatchObject({ branches: 1, builds: 1, logs: 1 });

  expect(await buddyPort(root).importFile(root.ownerId, file)).toMatchObject({ ok: true, created: true });

  expect(await countsOf(held.db, root.ownerId)).toMatchObject({ branches: 2, builds: 1, logs: 1 });
});

// The last file version whose agent part carried no reaction lines: a file users may still hold.
const BEFORE_REACTIONS = 3;

test("an agent part of the version before reaction lines restores with none; one that carries them at that version is refused", async () => {
  using held = await freshBuddyDb();
  await using source = await box(held.db);
  const { root, caller } = source;
  await caller.buddy.hatch({ grants: [], ...HATCH_FORM, connectionId: await boxModel(root, root.ownerId) });
  await caller.buddy.feed({ food: BUDDY_FOODS[0] });
  const original = present((await exportedFiles(root, root.ownerId)).get(AGENT_FILE));
  const {
    reactions,
    drawnSheets: _sheets,
    ...older
  } = z.looseObject({ reactions: z.array(z.json()), drawnSheets: z.array(z.json()) }).parse(JSON.parse(new TextDecoder().decode(original)));
  expect(reactions).toHaveLength(1);
  const restore = async (part: unknown): Promise<unknown> => {
    await caller.buddy.delete();
    return await buddyPort(root).importFile(root.ownerId, { filename: AGENT_FILE, bytes: bytesOfWire(part) });
  };
  const keptEvents = async (): Promise<readonly string[]> => (await caller.buddy.companion()).reactions.map((reaction) => reaction.event);

  expect(await restore({ ...older, schemaVersion: BEFORE_REACTIONS })).toMatchObject({ ok: true });
  expect(await keptEvents()).toStrictEqual([]);
  // The kept lines belong to the version that brought them: the version before it carrying them is refused.
  expect(await restore({ ...older, schemaVersion: BEFORE_REACTIONS, reactions })).toMatchObject({ ok: false, error: expect.stringContaining("do not match") });
  // Positive control: the part as exported brings its line back.
  expect(await restore({ ...older, reactions, drawnSheets: [] })).toMatchObject({ ok: true });
  expect(await keptEvents()).toStrictEqual(["fed"]);
});

// ── consent, stamps and a restore that fails part-way ─────────────────────────────────────────────

/** A fact of `fact`'s kind and text that its user kept, under a new id. */
function keptFactOf(root: ServerTestHarness, fact: { readonly kind: string; readonly text: string }): Record<string, unknown> {
  const at = root.clock.now();
  return { id: root.idSource.typeId(ID_PREFIX.buddyMemory), ...fact, useCount: 0, lastUsedAt: at, keptAt: at, createdAt: at };
}

test("a fact keeps its consent only from a part made under the familiar the account holds; another familiar's part, or a restore after a delete, leaves it waiting", async () => {
  using held = await freshBuddyDb();
  await using source = await box(held.db);
  const { root, caller } = source;
  await caller.buddy.hatch({ grants: [], ...HATCH_FORM, connectionId: await boxModel(root, root.ownerId) });
  const part = agentWireOf(present((await exportedFiles(root, root.ownerId)).get(AGENT_FILE)));
  const restore = async (forged: object): Promise<void> => {
    expect(await buddyPort(root).importFile(root.ownerId, { filename: AGENT_FILE, bytes: bytesOfWire(forged) })).toMatchObject({ ok: true, created: true });
  };
  const facts = async (): Promise<readonly unknown[]> => (await caller.buddy.listMemories()).map(({ kind, text, kept }) => ({ kind, text, kept }));

  // Positive control: the part names the familiar the account holds, so its kept fact stays kept.
  await restore({ ...part, memories: [keptFactOf(root, KEPT_FACT)] });
  expect(await facts()).toStrictEqual([{ ...KEPT_FACT, kept: true }]);

  // A part that names another familiar, as a crafted file would, plants no kept fact.
  await restore({ ...part, agentUserId: root.idSource.userId(), memories: [keptFactOf(root, WAITING_FACT)] });
  expect(await facts()).toStrictEqual(
    expect.arrayContaining([
      { ...KEPT_FACT, kept: true },
      { ...WAITING_FACT, kept: false },
    ]),
  );
  expect(await facts()).toHaveLength(2);

  // After a delete the restore hatches a new familiar, so even the account's own part leaves its facts waiting.
  await caller.buddy.delete();
  await restore({ ...part, memories: [keptFactOf(root, KEPT_FACT)] });
  expect(await facts()).toStrictEqual([{ ...KEPT_FACT, kept: false }]);
});

test("an agent part stamped past the restore time plus the clock-skew tolerance is refused and hatches nothing; at the tolerance it restores", async () => {
  using held = await freshBuddyDb();
  await using source = await box(held.db);
  const { root, caller } = source;
  await caller.buddy.hatch({ grants: [], ...HATCH_FORM, connectionId: await boxModel(root, root.ownerId) });
  const part = agentWireOf(present((await exportedFiles(root, root.ownerId)).get(AGENT_FILE)));
  await caller.buddy.delete();
  const unhatched = await buddyHeld(root, root.ownerId);
  const datedLine = "Back from tomorrow.";
  const datedAt = (at: number): Uint8Array =>
    bytesOfWire({ ...part, reactions: [{ eventKey: "dated", event: BUDDY_EVENTS[0], line: datedLine, source: BUDDY_REACTION_SOURCES[0], at }] });

  // A box whose clock runs a minute fast still restores, and one past the named tolerance is refused.
  expect(
    await buddyPort(root).importFile(root.ownerId, { filename: AGENT_FILE, bytes: datedAt(root.clock.now() + BUDDY_BACKUP_CLOCK_SKEW_MS + 1) }),
  ).toMatchObject({
    ok: false,
    error: expect.stringContaining("do not match"),
  });
  expect(await buddyHeld(root, root.ownerId)).toEqual(unhatched);

  // Positive control: the same line stamped at the tolerance bound lands.
  expect(await buddyPort(root).importFile(root.ownerId, { filename: AGENT_FILE, bytes: datedAt(root.clock.now() + BUDDY_BACKUP_CLOCK_SKEW_MS) })).toMatchObject(
    { ok: true, created: true },
  );
  expect((await caller.buddy.companion()).reactions.map((reaction) => reaction.line)).toStrictEqual([datedLine]);
});

// A restored line is cleaned before it is written, so no line in a file fails the reaction table's checks. A trigger the
// case plants refuses this one line instead: the write after the hatch fails as a database fault would.
const TRIGGER_REFUSED_LINE = "Refused at the table.";
const TRIGGER_REFUSAL = "restored line refused";
const refusedByTrigger = (error: unknown): boolean => error instanceof Error && error.cause instanceof Error && error.cause.message === TRIGGER_REFUSAL;

test("an agent part whose write fails after the hatch leaves no familiar and none of the rows it wrote; with a whole line it restores", async () => {
  using held = await freshBuddyDb();
  await using source = await box(held.db);
  const { root, caller } = source;
  await caller.buddy.hatch({ grants: [], ...HATCH_FORM, connectionId: await boxModel(root, root.ownerId) });
  const part = agentWireOf(present((await exportedFiles(root, root.ownerId)).get(AGENT_FILE)));
  await caller.buddy.delete();
  const unhatched = await buddyHeld(root, root.ownerId);
  expect(unhatched).toMatchObject({ status: { hatched: false }, agent: undefined });
  const saying = (line: string): Uint8Array =>
    bytesOfWire({
      ...part,
      // The fact lands in the buddy database before the line fails, so the restore has rows in both databases to take back.
      memories: [keptFactOf(root, KEPT_FACT)],
      reactions: [{ eventKey: "restored", event: BUDDY_EVENTS[0], line, source: BUDDY_REACTION_SOURCES[0], at: root.clock.now() }],
    });

  await root.db.run(
    sql`CREATE TRIGGER refuse_restored_line BEFORE INSERT ON buddy_reactions WHEN new.line = ${sql.raw(`'${TRIGGER_REFUSED_LINE}'`)} BEGIN SELECT RAISE(ABORT, ${sql.raw(`'${TRIGGER_REFUSAL}'`)}); END`,
  );
  await expect(buddyPort(root).importFile(root.ownerId, { filename: AGENT_FILE, bytes: saying(TRIGGER_REFUSED_LINE) })).rejects.toSatisfy(refusedByTrigger);
  expect(await buddyHeld(root, root.ownerId)).toEqual(unhatched);
  expect(await countsOf(held.db, root.ownerId)).toEqual(NOTHING);

  // Positive control: the same part with a line the table holds restores whole.
  expect(await buddyPort(root).importFile(root.ownerId, { filename: AGENT_FILE, bytes: saying("Back again.") })).toMatchObject({ ok: true, created: true });
  expect(await countsOf(held.db, root.ownerId)).toMatchObject({ memories: 1 });
  expect((await caller.buddy.companion()).reactions.map((reaction) => reaction.line)).toStrictEqual(["Back again."]);
});

test("a restore that fails after its writes keeps the buddy the account already holds", async () => {
  using held = await freshBuddyDb();
  await using source = await box(held.db);
  const { root, caller } = source;
  await caller.buddy.hatch({ grants: [], ...HATCH_FORM, connectionId: await boxModel(root, root.ownerId) });
  const part = agentWireOf(present((await exportedFiles(root, root.ownerId)).get(AGENT_FILE)));
  const kept = await buddyHeld(root, root.ownerId);
  expect(kept).toMatchObject({ status: { hatched: true } });

  await root.db.run(
    sql`CREATE TRIGGER refuse_restored_line BEFORE INSERT ON buddy_reactions WHEN new.line = ${sql.raw(`'${TRIGGER_REFUSED_LINE}'`)} BEGIN SELECT RAISE(ABORT, ${sql.raw(`'${TRIGGER_REFUSAL}'`)}); END`,
  );
  const bytes = bytesOfWire({
    ...part,
    memories: [keptFactOf(root, KEPT_FACT)],
    reactions: [{ eventKey: "restored", event: BUDDY_EVENTS[0], line: TRIGGER_REFUSED_LINE, source: BUDDY_REACTION_SOURCES[0], at: root.clock.now() }],
  });

  await expect(buddyPort(root).importFile(root.ownerId, { filename: AGENT_FILE, bytes })).rejects.toSatisfy(refusedByTrigger);
  // The restore did not hatch this buddy, so the failure takes nothing back: the account keeps the familiar it held.
  expect(await buddyHeld(root, root.ownerId)).toEqual(kept);
});

test("a session part whose build pairs an outcome with no end, or an end with no outcome, is refused by name and hatches nothing; paired, it restores", async () => {
  using held = await freshBuddyDb();
  await using source = await box(held.db);
  const { root, caller } = source;
  await hatched(root, caller);
  const session = await caller.buddy.startSession({ name: "ended" });
  const part = wireOf(sessionFile(await exportedFiles(root, root.ownerId), session.id));
  await caller.buddy.deleteSession({ sessionId: session.id });
  const at = root.clock.now();
  // The two halves of the builds table's own biconditional, each passing the file's schema alone.
  const withBuild = (outcome: (typeof BUDDY_BUILD_OUTCOMES)[number] | null, endedAt: number | null): Uint8Array =>
    bytesOfWire({
      ...part,
      builds: [
        {
          workloadId: root.idSource.typeId(ID_PREFIX.workload),
          startSeq: 0,
          ordinal: 0,
          preamble: "",
          outcome,
          endedAt,
          createdAt: at,
        },
      ],
    });
  const filename = `session-${session.id}.json`;
  const outcomeWithoutEnd = { ok: false, error: expect.stringContaining("has an outcome and no end") };
  const endWithoutOutcome = { ok: false, error: expect.stringContaining("has an end and no outcome") };

  const kept = await buddyHeld(root, root.ownerId);
  expect(kept).toMatchObject({ status: { hatched: true } });
  expect(await buddyPort(root).importFile(root.ownerId, { filename, bytes: withBuild(BUDDY_BUILD_OUTCOMES[0], null) })).toMatchObject(outcomeWithoutEnd);
  expect(await buddyPort(root).importFile(root.ownerId, { filename, bytes: withBuild(null, at) })).toMatchObject(endWithoutOutcome);
  expect(await buddyHeld(root, root.ownerId)).toEqual(kept);

  await caller.buddy.delete();
  const unhatched = await buddyHeld(root, root.ownerId);
  expect(await buddyPort(root).importFile(root.ownerId, { filename, bytes: withBuild(BUDDY_BUILD_OUTCOMES[0], null) })).toMatchObject(outcomeWithoutEnd);
  expect(await buddyPort(root).importFile(root.ownerId, { filename, bytes: withBuild(null, at) })).toMatchObject(endWithoutOutcome);
  expect(await buddyHeld(root, root.ownerId)).toEqual(unhatched);
  expect(await countsOf(held.db, root.ownerId)).toEqual(NOTHING);

  // Positive control: the build with its end restores, and hatches the familiar.
  expect(await buddyPort(root).importFile(root.ownerId, { filename, bytes: withBuild(BUDDY_BUILD_OUTCOMES[0], at) })).toMatchObject({
    ok: true,
    created: true,
  });
  expect(await countsOf(held.db, root.ownerId)).toMatchObject({ branches: 1, builds: 1 });
  expect(await buddyHeld(root, root.ownerId)).toMatchObject({ status: { hatched: true } });
});
