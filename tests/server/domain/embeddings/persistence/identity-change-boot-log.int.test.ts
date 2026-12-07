// Boot's stale-space catch-up names the one-time re-index a changed generation identity causes, with the number of
// spaces it re-derived, and a boot after the rebuild finished says nothing. A generation the current identity no longer
// accepts for the same binding carries a fingerprint neither the current nor the pre-narrowing identity mints; the case
// plants one by pointing an owner's stored target at a copy of its generation row under another id and fingerprint.
// @subject packages/server/src/domain/embeddings/verbs/embedding-reindex-triggers.ts
// @subject packages/server/src/domain/embeddings/verbs/stale-generation-owners.ts

import { createCharacterSchema } from "@orb/contracts/character";
import type { StartWorkloadInput } from "@orb/contracts/workloads";
import { embedGenerations, embedGenerationTargets, embedSpaceState } from "@orb/db";
import type { EmbedGenerationId, UserId } from "@orb/kit/ids";
import { brandedId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  seedEmbeddingConnection,
} from "@orb/testkit/node/composed";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { executeAdmitted } from "../../workloads/funding.fixtures.ts";

const CARD_INDEX = { kind: "index", params: { source: "text" } } satisfies StartWorkloadInput;
const LOG_SCAN_LIMIT = 500;
const logRecordSchema = z.looseObject({ event: z.string().optional(), spaces: z.number().optional(), owners: z.number().optional() });
// Each rebuild's sweeps can queue the next kind, so the drain stops at a pass that finds nothing queued.
const DRAIN_PASS_LIMIT = 10;

const corpusExecution = (): ReturnType<typeof createCorpusProviderExecution>["execute"] =>
  createCorpusProviderExecution({
    modelIds: [CORPUS_TEXT_MODEL, CORPUS_EMBED_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: new Map(),
    images: [],
  }).execute;

/** One owner with a card, an embedder bound, and the first index run finished: the owner now holds a stored target. */
async function indexOwner(root: ServerTestHarness, ownerId: UserId): Promise<void> {
  const principal = await root.principalFor(ownerId);
  const embed = await seedEmbeddingConnection(root, principal, { model: CORPUS_EMBED_MODEL });
  await root.services.connection.setBinding({ principal, task: "embed", connectionId: embed.id });
  await root.services.character.create({
    principal,
    input: createCharacterSchema.parse({ name: `Keeper ${ownerId}`, handle: `keeper-${ownerId}`, description: "Tends the ledger room." }),
  });
  const job = await root.services.workloads.start({ caller: principal, ownerId, mode: "singular", input: CARD_INDEX });
  await executeAdmitted(root, job.id);
  await root.settleBackground();
}

/** Store the owner's embed target under a generation the current identity does not accept. */
async function mintUnderPreviousHash(root: ServerTestHarness, ownerId: UserId): Promise<void> {
  const target = await root.db
    .select()
    .from(embedGenerationTargets)
    .where(and(eq(embedGenerationTargets.ownerId, ownerId), eq(embedGenerationTargets.task, "embed")))
    .get();
  if (target === undefined) {
    throw new Error("the first index run stored no target");
  }
  const current = await root.db.select().from(embedGenerations).where(eq(embedGenerations.id, target.generationId)).get();
  if (current === undefined) {
    throw new Error("the stored target names no generation row");
  }
  const previous: EmbedGenerationId = brandedId("EmbedGenerationId").parse(`previous-hash-${ownerId}`);
  await root.db.insert(embedGenerations).values({ ...current, id: previous, fingerprint: `previous-hash-${ownerId}` });
  await root.db.update(embedGenerationTargets).set({ generationId: previous }).where(eq(embedGenerationTargets.ownerId, ownerId));
  await root.db.update(embedSpaceState).set({ activeGenerationId: previous }).where(eq(embedSpaceState.activeGenerationId, current.id));
}

/** Run every queued workload the catch-up admitted to its end, as the worker would. */
async function drainQueued(root: ServerTestHarness, ownerIds: readonly UserId[]): Promise<void> {
  const admin = await root.principalFor(root.ownerId);
  for (let pass = 0; pass < DRAIN_PASS_LIMIT; pass += 1) {
    const queued = (await Promise.all(ownerIds.map((ownerId) => root.services.workloads.list({ caller: admin, ownerId, status: "queued" })))).flat();
    if (queued.length === 0) {
      return;
    }
    for (const run of queued) {
      await executeAdmitted(root, run.id);
    }
    await root.settleBackground();
  }
  throw new Error("the catch-up kept queueing work past the drain limit");
}

// The re-derived-spaces record is the only log record carrying a `spaces` count; its event name stays inside the embeddings domain.
const rederivedLogs = (root: ServerTestHarness): readonly z.infer<typeof logRecordSchema>[] =>
  root.observability
    .logLines(LOG_SCAN_LIMIT)
    .map((line) => logRecordSchema.parse(JSON.parse(line)))
    .filter((record) => record.spaces !== undefined);

const boot = async (root: ServerTestHarness): Promise<void> => {
  root.app.detachStaleSpaceReindex();
  await root.settleBackground();
};

test("the first boot over ids minted under the previous hash logs how many spaces it re-derived, and a boot after the rebuild logs nothing", async () => {
  await using root = await createServerHarness({ providerFetch: corpusExecution(), logLevel: "info", startJobs: false });
  const owners = [root.ownerId, (await root.actor()).id];
  for (const ownerId of owners) {
    await indexOwner(root, ownerId);
    await mintUnderPreviousHash(root, ownerId);
  }

  await boot(root);
  expect(rederivedLogs(root)).toEqual([expect.objectContaining({ spaces: owners.length, owners: owners.length })]);

  // The catch-up moved every target to the id the current identity mints; its queued rebuilds finish the promotion.
  await drainQueued(root, owners);
  await boot(root);
  expect(rederivedLogs(root)).toHaveLength(1);
  const admin = await root.principalFor(root.ownerId);
  for (const ownerId of owners) {
    expect(await root.services.workloads.list({ caller: admin, ownerId, status: "queued" })).toEqual([]);
  }
});

test("the logged count is the spaces whose stored id moved, not the owners the catch-up covers", async () => {
  await using root = await createServerHarness({ providerFetch: corpusExecution(), logLevel: "info", startJobs: false });
  const owners = [root.ownerId, (await root.actor()).id];
  for (const ownerId of owners) {
    await indexOwner(root, ownerId);
  }
  const [moved] = owners;
  if (moved === undefined) {
    throw new Error("the root has no owner");
  }
  await mintUnderPreviousHash(root, moved);

  await boot(root);
  expect(rederivedLogs(root)).toEqual([expect.objectContaining({ spaces: 1 })]);
});
