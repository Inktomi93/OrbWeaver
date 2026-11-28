// A finished distill row names the cards whose summary failed, and a finished avatar backfill row names the staged cards it left unlinked. The
// distill run is real: the server's scripted summarizer returns nothing usable for the card, the workload runs to its end, and the row's
// stored result is what the renderer reads.
// @subject packages/client/src/features/workloads/lib/workloads-result-copy.ts
// @subject packages/server/src/domain/discovery/workload-contributions.ts
import { createCharacterSchema } from "@orb/contracts/character";
import { AUTH_FALLBACK_KEY, AUTH_MODE_KEY } from "@orb/contracts/identity";
import type { WorkloadResultByKind } from "@orb/contracts/workloads";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  seedCorpusConnections,
  WORKLOAD_DEADLINE_MS,
} from "@orb/testkit/node/composed";
import {
  AVATAR_BACKFILL_MISMATCH_LABEL,
  TOKEN_BACKFILL_ALREADY_ESTIMATED_LABEL,
  TOKEN_BACKFILL_ALREADY_MEASURED_LABEL,
  workloadResultSummary,
} from "#client/features/workloads/lib/workloads-result-copy.ts";

const DISTILLATION_REPLY = "character_distillation";

test("a distill run whose summarizer returns nothing usable stores its failed count and the finished row names it", async () => {
  const replies = new Map(CORPUS_STRUCTURED_REPLIES);
  replies.set(DISTILLATION_REPLY, "not the grammar the pass asked for");
  const wire = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "unused",
    structuredReplies: replies,
    images: [],
  });
  await using root = await createServerHarness({
    env: { [AUTH_MODE_KEY]: "single-user", [AUTH_FALLBACK_KEY]: "owner" },
    physicalPeer: () => "127.0.0.1",
    startJobs: false,
    providerFetch: wire.execute,
  });
  const run = root.runAdmittedWorkload;
  if (run === undefined) {
    throw new Error("the harness owns workload execution only with startJobs: false");
  }
  const owner = await root.principalFor(root.ownerId);
  await seedCorpusConnections(root, owner);
  await root.services.character.create({
    principal: owner,
    input: createCharacterSchema.parse({ handle: "unsummarized", name: "Unsummarized", description: "A keeper the summarizer cannot read." }),
  });
  const started = await root.services.workloads.start({
    caller: owner,
    ownerId: owner.userId,
    mode: "singular",
    input: { kind: "distill-characters", params: {} },
  });
  await run(started.id, AbortSignal.timeout(WORKLOAD_DEADLINE_MS));
  const row = await root.services.workloads.get({ caller: owner, id: started.id });
  if (row.kind !== "distill-characters" || row.poison || row.result === null) {
    throw new Error("the run left no typed distill-characters result");
  }

  expect(row.result).toMatchObject({ scanned: expect.any(Number), written: 0, failed: 1 });
  expect(workloadResultSummary(row.kind, row.result)).toContain("1 failed");
});

test("an avatar backfill that left staged cards unlinked names how many, and a clean pass names none", () => {
  const left: WorkloadResultByKind["assets-backfill"] = { scanned: 3, changed: 2, dryRun: false, failed: 1 };
  const clean: WorkloadResultByKind["assets-backfill"] = { scanned: 3, changed: 3, dryRun: false };
  expect(workloadResultSummary("assets-backfill", left)).toContain(`1 ${AVATAR_BACKFILL_MISMATCH_LABEL}`);
  expect(workloadResultSummary("assets-backfill", clean)).not.toContain(AVATAR_BACKFILL_MISMATCH_LABEL);
});

test("a token backfill that found variants already settled names how many of each kind, and a first pass names none", () => {
  const settled: WorkloadResultByKind["import-token-usage-backfill"] = {
    scanned: 9,
    exactRecovered: 1,
    legacyPromoted: 0,
    estimated: 2,
    alreadyMeasured: 4,
    alreadyEstimated: 2,
    compareAndSetSkipped: 0,
    dryRun: false,
  };
  const first: WorkloadResultByKind["import-token-usage-backfill"] = { ...settled, alreadyMeasured: 0, alreadyEstimated: 0 };
  const summary = workloadResultSummary("import-token-usage-backfill", settled);
  expect(summary).toContain(`4 ${TOKEN_BACKFILL_ALREADY_MEASURED_LABEL}`);
  expect(summary).toContain(`2 ${TOKEN_BACKFILL_ALREADY_ESTIMATED_LABEL}`);
  // The positive control: the same row without the settled counts still renders its other facts, so a missing label is not a missing summary.
  expect(workloadResultSummary("import-token-usage-backfill", first)).toContain("9 variants");
  expect(workloadResultSummary("import-token-usage-backfill", first)).not.toContain(TOKEN_BACKFILL_ALREADY_MEASURED_LABEL);
  expect(workloadResultSummary("import-token-usage-backfill", first)).not.toContain(TOKEN_BACKFILL_ALREADY_ESTIMATED_LABEL);
});
