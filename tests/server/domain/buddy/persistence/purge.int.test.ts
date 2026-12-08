// Deleting a buddy leaves no footprint (D362): every buddy-database table holds no row of its user afterwards, drafts
// and the chat record included, and neither does the workloads table hold a build of theirs, while another user's rows
// and the user's other kinds of work stay. It holds both for the delete verb and for the boot sweep after a delete that
// stopped once the principal was gone. The tables are read off the schema module itself, so a table added later is
// checked here without an edit. Storage-subject suite: a deleted buddy has no production read left to show its rows are
// gone. Red: a purge that skips a table leaves that table's rows. The delete also unlists the drawings the user's hatch
// runs packed, which key on the user, and the sweep finds a buddy whose only rows are its facts.
// @subject packages/server/src/domain/buddy/persistence/workspace.ts
// @subject packages/server/src/domain/buddy/persistence/hatch.ts
// @subject packages/server/src/domain/buddy/verbs/delete.ts
// @subject packages/server/src/domain/workloads/verbs/purge-owner.ts
// @subject packages/db/src/buddy/schema.ts

import { BUDDY_MEMORY_KINDS, BUDDY_OWN_SHEET_ROWS } from "@orb/contracts/buddy";
import type { AgentAction, Principal } from "@orb/contracts/identity";
import { BUDDY_TASK, CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import type { WorkloadKind } from "@orb/contracts/workloads";
import { BUDDY_BUILD_WORKLOAD_KIND } from "@orb/contracts/workloads";
import { assets, buddyDrawnSheets, buddyHatchRows, buddyHatchRuns, workloads } from "@orb/db";
// biome-ignore lint/performance/noNamespaceImport: the denominator is every buddy-database table, including future tables that named imports would omit.
import * as buddySchema from "@orb/db/buddy-schema";
import type { AssetId, BuddyBranchId, UserId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { finiteReplies } from "@orb/testkit/iso";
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
  freshBuddyDb,
  makeAssetBytes,
  seedAsset,
} from "@orb/testkit/node/composed";
import { and, eq, getTableName, is } from "drizzle-orm";
import { getTableConfig, SQLiteTable } from "drizzle-orm/sqlite-core";
import { buddyModel } from "../buddy-model.ts";
import { builtResult, runBuild } from "../verbs/build-run.ts";

const GRANTS = ["propose", "settings"] as const satisfies readonly AgentAction[];
// A kind of work a member queues outside the buddy, which a buddy delete must leave.
const OTHER_KIND = "index" satisfies WorkloadKind;

// Every buddy-database table that names its owner, with that column.
const OWNED_TABLES = Object.values(buddySchema).flatMap((value) => {
  if (!is(value, SQLiteTable)) {
    return [];
  }
  const owner = getTableConfig(value).columns.find((column) => column.name === "owner_user_id");
  return owner === undefined ? [] : [{ table: value, owner }];
});

// How the buddy goes: the delete verb, or its first step alone (as after a crash) and then the orphan sweep.
const REMOVALS = {
  delete: async (root: ServerTestHarness, owner: Principal) => {
    await (await root.internalCallerFor(owner.userId)).buddy.delete();
  },
  sweep: async (root: ServerTestHarness, owner: Principal) => {
    expect(await root.app.sessions.deleteAgentPrincipal(owner.userId)).not.toBeNull();
    expect(await root.services.buddy.sweepOrphans()).toBe(1);
  },
} as const satisfies Record<string, (root: ServerTestHarness, owner: Principal) => Promise<void>>;

test.for(Object.entries(REMOVALS))(
  "removing a buddy by %s leaves no row of its user in any buddy table or build, and another user's rows stay",
  async ([, remove]) => {
    using replies = finiteReplies(
      "purge",
      [1, 2, 3, 4].map((n) => ({ text: `Reply ${String(n)}.`, toolCalls: [] })),
    );
    const provider = createCorpusProviderExecution({
      modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
      embedding: CORPUS_EMBEDDING_VECTOR,
      chatText: "",
      structuredReplies: CORPUS_STRUCTURED_REPLIES,
      images: [],
      completion: () => replies.take(),
    });
    using held = await freshBuddyDb();
    await using root = await createServerHarness({ buddyDb: held.db, providerFetch: provider.execute, startJobs: false });
    await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });

    // A buddy with a session that holds a file and a build, a waiting draft, and a chat record.
    const busyBuddy = async (harness: ServerTestHarness): Promise<Principal> => {
      const member = await harness.actor();
      const principal = await harness.principalFor(member.id);
      const caller = await harness.internalCallerFor(member.id);
      await caller.buddy.hatch({ grants: [...GRANTS], connectionId: await buddyModel(caller) });
      const connection = await harness.services.connection.create({
        principal,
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
      await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id });
      const sessionId: BuddyBranchId = (await caller.buddy.startSession({ name: "purge" })).id;
      await harness.services.buddy.runWorkbench({ principal, sessionId, script: "printf 'x' > a.txt" });
      builtResult(await runBuild(root, principal, { sessionId, text: "Hello." }));
      const draft = await harness.services.buddy.writeDraft({
        principal,
        kind: "settings",
        value: { changes: [{ section: "chat", key: "enterSends", value: false }] },
      });
      expect(draft).toMatchObject({ kind: "stored" });
      await caller.buddy.chat({ text: "Hi." });
      // Work of another kind the same user queued: the delete leaves it.
      await caller.workloads.start({ input: { kind: OTHER_KIND, params: { source: "text" } }, mode: "singular" });
      return principal;
    };
    const rowsOf = async (userId: UserId): Promise<Readonly<Record<string, number>>> => {
      const counts: Record<string, number> = {};
      for (const { table, owner } of OWNED_TABLES) {
        counts[getTableName(table)] = (await held.db.select().from(table).where(eq(owner, userId))).length;
      }
      return counts;
    };
    const filled = (counts: Readonly<Record<string, number>>): readonly string[] =>
      Object.entries(counts)
        .filter(([, count]) => count > 0)
        .map(([name]) => name)
        .toSorted();

    const workloadsOf = async (userId: UserId, kind: WorkloadKind): Promise<number> =>
      (
        await root.db
          .select({ id: workloads.id })
          .from(workloads)
          .where(and(eq(workloads.ownerId, userId), eq(workloads.kind, kind)))
      ).length;
    const workOf = async (userId: UserId): Promise<Readonly<Record<string, number>>> => ({
      builds: await workloadsOf(userId, BUDDY_BUILD_WORKLOAD_KIND),
      other: await workloadsOf(userId, OTHER_KIND),
    });

    const mine = await busyBuddy(root);
    const theirs = await busyBuddy(root);
    // The positive control: the rows this case can produce are there before the delete, drafts and chat included.
    const before = filled(await rowsOf(mine.userId));
    expect(before).toEqual(
      expect.arrayContaining([getTableName(buddySchema.buddyDrafts), getTableName(buddySchema.buddyChatEntries), getTableName(buddySchema.buddyBuilds)]),
    );

    const work = await workOf(mine.userId);
    expect(work).toStrictEqual({ builds: 1, other: 1 });

    await remove(root, mine);
    expect(filled(await rowsOf(mine.userId))).toEqual([]);
    expect(filled(await rowsOf(theirs.userId))).toEqual(before);
    expect(await workOf(mine.userId)).toStrictEqual({ builds: 0, other: 1 });
    expect(await workOf(theirs.userId)).toStrictEqual(work);
  },
);

/** A root with the buddy switched on and one member per name, each hatched on the corpus model. */
async function hatchedMembers(root: ServerTestHarness, count: number): Promise<readonly Principal[]> {
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const members: Principal[] = [];
  for (let made = 0; made < count; made += 1) {
    const member = await root.actor();
    const caller = await root.internalCallerFor(member.id);
    await caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller) });
    members.push(await root.principalFor(member.id));
  }
  return members;
}

test("deleting a buddy unlists the drawings its user's hatch runs packed, and another user's drawings stay", async () => {
  await using root = await createServerHarness({ startJobs: false });
  const [mine, theirs] = await hatchedMembers(root, 2);
  if (mine === undefined || theirs === undefined) {
    throw new Error("the case hatched fewer than two buddies");
  }
  // The drawings key on the user, so they are planted here as a packed hatch run lists them.
  for (const principal of [mine, theirs]) {
    const { stored } = await seedAsset(root, {
      automationDepth: 0,
      principal,
      bytes: makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)),
      kind: "generated",
      mime: "image/png",
    });
    await root.db.insert(buddyDrawnSheets).values({ ownerUserId: principal.userId, sheetAssetId: stored.assetId, number: 1, createdAt: root.clock.now() });
  }
  const mineCaller = await root.internalCallerFor(mine.userId);
  const theirsCaller = await root.internalCallerFor(theirs.userId);
  const theirDrawings = await theirsCaller.buddy.drawnPets();
  // Positive control: both users list their drawing before the delete.
  expect(await mineCaller.buddy.drawnPets()).toHaveLength(1);
  expect(theirDrawings).toHaveLength(1);

  await mineCaller.buddy.delete();

  expect(await mineCaller.buddy.drawnPets()).toStrictEqual([]);
  expect(await theirsCaller.buddy.drawnPets()).toStrictEqual(theirDrawings);
});

test("deleting a buddy removes the hatch run its user drew in and every row it drew, and the images stay the user's assets", async () => {
  await using root = await createServerHarness({ startJobs: false });
  const [mine, theirs] = await hatchedMembers(root, 2);
  if (mine === undefined || theirs === undefined) {
    throw new Error("the case hatched fewer than two buddies");
  }
  // A run and one drawn row per user, planted as the draw verbs leave them; the row's sheet is the user's image.
  const drew = async (principal: Principal): Promise<{ readonly userId: UserId; readonly image: AssetId }> => {
    const { stored } = await seedAsset(root, {
      automationDepth: 0,
      principal,
      bytes: makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)),
      kind: "generated",
      mime: "image/png",
    });
    await root.db.insert(buddyHatchRuns).values({
      ownerUserId: principal.userId,
      identity: "a round cat",
      expression: "smiling",
      style: "pixel art",
      view: "side",
      symmetric: false,
      canonicalAssetId: stored.assetId,
      canonicalApprovedAt: root.clock.now(),
      createdAt: root.clock.now(),
    });
    await root.db.insert(buddyHatchRows).values({
      ownerUserId: principal.userId,
      row: BUDDY_OWN_SHEET_ROWS[0],
      sheetAssetId: stored.assetId,
      mirrored: false,
      drawnAt: root.clock.now(),
    });
    return { userId: principal.userId, image: stored.assetId };
  };
  const mineDrawn = await drew(mine);
  const theirsDrawn = await drew(theirs);
  const runsOf = async (userId: UserId): Promise<{ readonly runs: number; readonly rows: number }> => ({
    runs: (await root.db.select().from(buddyHatchRuns).where(eq(buddyHatchRuns.ownerUserId, userId))).length,
    rows: (await root.db.select().from(buddyHatchRows).where(eq(buddyHatchRows.ownerUserId, userId))).length,
  });
  const imageOf = async (assetId: AssetId): Promise<number> => (await root.db.select({ id: assets.id }).from(assets).where(eq(assets.id, assetId))).length;
  // Positive control: both users hold their run, its row, and the image the row was drawn from.
  expect(await runsOf(mineDrawn.userId)).toStrictEqual({ runs: 1, rows: 1 });
  expect(await runsOf(theirsDrawn.userId)).toStrictEqual({ runs: 1, rows: 1 });
  expect(await imageOf(mineDrawn.image)).toBe(1);

  await (await root.internalCallerFor(mineDrawn.userId)).buddy.delete();

  expect(await runsOf(mineDrawn.userId)).toStrictEqual({ runs: 0, rows: 0 });
  expect(await runsOf(theirsDrawn.userId)).toStrictEqual({ runs: 1, rows: 1 });
  // The familiar does not own the user's pictures: removing its rows leaves the images.
  expect(await imageOf(mineDrawn.image)).toBe(1);
});

test("the orphan sweep finds a buddy whose only rows are the facts it keeps, and removes them once its principal is gone", async () => {
  using held = await freshBuddyDb();
  await using root = await createServerHarness({ buddyDb: held.db, startJobs: false });
  const [owner, bystander] = await hatchedMembers(root, 2);
  if (owner === undefined || bystander === undefined) {
    throw new Error("the case hatched fewer than two buddies");
  }
  const agentUserId = await root.app.sessions.findAgentPrincipal(owner.userId);
  if (agentUserId === null) {
    throw new Error("the hatch minted no principal");
  }
  const liveAgent = await root.app.sessions.findAgentPrincipal(bystander.userId);
  if (liveAgent === null) {
    throw new Error("the bystander's hatch minted no principal");
  }
  const at = root.clock.now();
  await held.db.insert(buddySchema.buddyMemories).values({
    id: root.idSource.typeId(ID_PREFIX.buddyMemory),
    ownerUserId: owner.userId,
    agentUserId,
    kind: BUDDY_MEMORY_KINDS[0],
    text: "Prefers dark themes.",
    useCount: 0,
    lastUsedAt: at,
    keptAt: at,
    createdAt: at,
  });
  const factsOf = async (): Promise<number> =>
    (await held.db.select().from(buddySchema.buddyMemories).where(eq(buddySchema.buddyMemories.ownerUserId, owner.userId))).length;

  // Positive control: a buddy whose principal stands keeps its facts through the sweep.
  expect(await root.services.buddy.sweepOrphans()).toBe(0);
  expect(await factsOf()).toBe(1);

  expect(await root.app.sessions.deleteAgentPrincipal(owner.userId)).toBe(agentUserId);
  expect(await root.services.buddy.sweepOrphans()).toBe(1);
  expect(await factsOf()).toBe(0);

  // A workspace whose owner's user row is gone while its agent still stands is the sweep's other arm: it purges too.
  const ghost = root.idSource.userId();
  await held.db.insert(buddySchema.buddyMemories).values({
    id: root.idSource.typeId(ID_PREFIX.buddyMemory),
    ownerUserId: ghost,
    agentUserId: liveAgent,
    kind: BUDDY_MEMORY_KINDS[0],
    text: "Nobody owns this.",
    useCount: 0,
    lastUsedAt: at,
    keptAt: at,
    createdAt: at,
  });
  expect(await root.services.buddy.sweepOrphans()).toBe(1);
  expect((await held.db.select().from(buddySchema.buddyMemories).where(eq(buddySchema.buddyMemories.ownerUserId, ghost))).length).toBe(0);
});
