// A root that opens over a box's stored databases runs boot's post-compose steps the lifecycle runs: a buddy workspace
// row whose user is gone is swept, an owner whose stored embedding target no identity accepts gets its one-time re-index
// raised, and a target stored with the pre-narrowing fingerprint raises none and has the fingerprint rewritten, with no call
// from the case. Production entry: `createServerHarness`, whose construction makes the lifecycle's `runPostComposeBoot` call.
// Layer: storage-subject integration. Red: a root that skips a step leaves the orphan row, logs no re-derived space for the
// stale target, or re-indexes (or leaves unrewritten) the old-scheme one.
// @subject packages/server/src/entry/boot/post-compose.ts

import { BUDDY_MEMORY_KINDS } from "@orb/contracts/buddy";
import { createCharacterSchema } from "@orb/contracts/character";
import type { StartWorkloadInput } from "@orb/contracts/workloads";
import { embedGenerations, embedGenerationTargets, embedSpaceState } from "@orb/db";
import { buddyMemories } from "@orb/db/buddy-schema";
import type { EmbedGenerationId, UserId } from "@orb/kit/ids";
import { brandedId, ID_PREFIX } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  freshBuddyDb,
  freshDb,
  seedEmbeddingConnection,
} from "@orb/testkit/node/composed";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { executeAdmitted } from "../../../domain/workloads/funding.fixtures.ts";

const CARD_INDEX = { kind: "index", params: { source: "text" } } satisfies StartWorkloadInput;
const LOG_SCAN_LIMIT = 500;
const logRecordSchema = z.looseObject({ event: z.string().optional(), spaces: z.number().optional() });

const corpusExecution = (): ReturnType<typeof createCorpusProviderExecution>["execute"] =>
  createCorpusProviderExecution({
    modelIds: [CORPUS_TEXT_MODEL, CORPUS_EMBED_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: new Map(),
    images: [],
  }).execute;

type Lineage = Pick<ServerTestHarness, "ownerId" | "clock" | "ids">;

test("a root opened over a buddy database sweeps the workspace rows of a user who is gone", async () => {
  using held = await freshDb();
  using buddy = await freshBuddyDb();
  let lineage: Lineage;
  {
    await using first = await createServerHarness({ db: held.db, buddyDb: buddy.db, startJobs: false });
    const at = first.clock.now();
    // Neither the owner nor the agent has a user row: the state a purge that stopped before the buddy database leaves.
    await buddy.db.insert(buddyMemories).values({
      id: first.idSource.typeId(ID_PREFIX.buddyMemory),
      ownerUserId: first.idSource.userId(),
      agentUserId: first.idSource.userId(),
      kind: BUDDY_MEMORY_KINDS[0],
      text: "Prefers dark themes.",
      useCount: 0,
      lastUsedAt: at,
      keptAt: at,
      createdAt: at,
    });
    lineage = { ownerId: first.ownerId, clock: first.clock, ids: first.ids };
  }
  expect(await buddy.db.select({ id: buddyMemories.id }).from(buddyMemories)).toHaveLength(1);

  await using _second = await createServerHarness({ db: held.db, buddyDb: buddy.db, ...lineage, startJobs: false });

  expect(await buddy.db.select({ id: buddyMemories.id }).from(buddyMemories)).toEqual([]);
});

// What the identity before the narrowing stored for the corpus embedder after one index run (every resolved feature hashed),
// read from the generation row that code wrote for this same seeded connection, never derived from the code under test.
const STORED_BEFORE_NARROWING = "e2e54a81f33a797e355228d19a2950bdbeadc28e3db53535e8b50173b3a88840";

/** The fingerprint of a target stored by no identity at all: neither the current nor the pre-narrowing scheme mints it. */
const staleFingerprintOf = (ownerId: UserId): string => `previous-hash-${ownerId}`;

/**
 * Index one card for the owner, then store their embed target under an id and a fingerprint the current identity does not mint.
 * @returns the fingerprint the current identity minted for the target before it was replaced.
 */
async function indexUnderPreviousHash(root: ServerTestHarness, ownerId: UserId, plantedFingerprint: string): Promise<string> {
  const principal = await root.principalFor(ownerId);
  const embed = await seedEmbeddingConnection(root, principal, { model: CORPUS_EMBED_MODEL });
  await root.services.connection.setBinding({ principal, task: "embed", connectionId: embed.id });
  await root.services.character.create({
    principal,
    input: createCharacterSchema.parse({ name: "Keeper", handle: "keeper", description: "Tends the ledger room." }),
  });
  const job = await root.services.workloads.start({ caller: principal, ownerId, mode: "singular", input: CARD_INDEX });
  await executeAdmitted(root, job.id);
  await root.settleBackground();
  const target = await root.db
    .select()
    .from(embedGenerationTargets)
    .where(and(eq(embedGenerationTargets.ownerId, ownerId), eq(embedGenerationTargets.task, "embed")))
    .get();
  const current = target === undefined ? undefined : await root.db.select().from(embedGenerations).where(eq(embedGenerations.id, target.generationId)).get();
  if (current === undefined) {
    throw new Error("the first index run stored no target generation");
  }
  const previous: EmbedGenerationId = brandedId("EmbedGenerationId").parse(`previous-hash-${ownerId}`);
  await root.db.insert(embedGenerations).values({ ...current, id: previous, fingerprint: plantedFingerprint });
  await root.db.update(embedGenerationTargets).set({ generationId: previous }).where(eq(embedGenerationTargets.ownerId, ownerId));
  await root.db.update(embedSpaceState).set({ activeGenerationId: previous }).where(eq(embedSpaceState.activeGenerationId, current.id));
  return current.fingerprint;
}

// The re-derived-spaces record is the only log record carrying a `spaces` count; its event name stays inside the embeddings domain.
const rederivedLogs = (root: ServerTestHarness): readonly z.infer<typeof logRecordSchema>[] =>
  root.observability
    .logLines(LOG_SCAN_LIMIT)
    .map((line) => logRecordSchema.parse(JSON.parse(line)))
    .filter((record) => record.spaces !== undefined);

test("a root opened over an owner whose embed target was minted under the previous identity raises the re-index", async () => {
  using held = await freshDb();
  let lineage: Lineage;
  {
    await using first = await createServerHarness({ db: held.db, providerFetch: corpusExecution(), logLevel: "info", startJobs: false });
    await indexUnderPreviousHash(first, first.ownerId, staleFingerprintOf(first.ownerId));
    // Positive control: the first root opened before the stale target existed, so its own boot found nothing to re-derive.
    expect(rederivedLogs(first)).toEqual([]);
    lineage = { ownerId: first.ownerId, clock: first.clock, ids: first.ids };
  }

  await using second = await createServerHarness({ db: held.db, providerFetch: corpusExecution(), logLevel: "info", startJobs: false, ...lineage });
  await second.settleBackground();

  expect(rederivedLogs(second)).toEqual([expect.objectContaining({ spaces: 1 })]);
});

test("a root opened over an owner whose embed target carries the pre-narrowing fingerprint raises no re-index and rewrites it", async () => {
  using held = await freshDb();
  let lineage: Lineage;
  let narrowed: string;
  {
    await using first = await createServerHarness({ db: held.db, providerFetch: corpusExecution(), logLevel: "info", startJobs: false });
    narrowed = await indexUnderPreviousHash(first, first.ownerId, STORED_BEFORE_NARROWING);
    // Positive control: the planted fingerprint is a different one from the current scheme's, so the rewrite below is a change.
    expect(narrowed).not.toBe(STORED_BEFORE_NARROWING);
    lineage = { ownerId: first.ownerId, clock: first.clock, ids: first.ids };
  }

  await using second = await createServerHarness({ db: held.db, providerFetch: corpusExecution(), logLevel: "info", startJobs: false, ...lineage });
  await second.settleBackground();

  expect(rederivedLogs(second)).toEqual([]);
  const stored = await second.db.select({ fingerprint: embedGenerations.fingerprint }).from(embedGenerations);
  expect(stored.map((row) => row.fingerprint)).toContain(narrowed);
  expect(stored.map((row) => row.fingerprint)).not.toContain(STORED_BEFORE_NARROWING);
});
