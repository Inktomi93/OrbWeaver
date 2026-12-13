// @subject packages/server/src/domain/chat/memory/generate/digests.ts
// @subject packages/server/src/domain/chat/memory/backfill/backfill.ts
// A cancel that lands while the sweep's summarize batch is in flight ends the batch: the unfinished blocks are not
// re-sent one by one under the cancelled signal, and no block is logged as a summarizer fault the cancel caused.
import { createCharacterSchema } from "@orb/contracts/character";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
  MEMORY_BACKFILL_BLOCK_SIZE,
  memoryBackfillLines,
  SUMMARIZE_TRANSCRIPT_MARKER,
} from "@orb/testkit/node/composed";
import { z } from "zod";

const LOG_SCAN_LIMIT = 2000;
const ISOLATED_FAULT = "memory digest: block summarize FAILED";
const logRecordSchema = z.looseObject({ level: z.string(), msg: z.string().optional() });

test("a cancel during the digest batch logs no per-block summarizer fault", async () => {
  const lifetime = new AbortController();
  let summarizeRequests = 0;
  const physical = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    chatText: "The keeper nods.",
  });
  await using h = await createChatRoot({
    server: { startJobs: false, logLevel: "error" },
    // The batch's first request is the cancel's moment: the signal settles, then the upstream answers with a failure.
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "POST" && (await request.clone().text()).includes(SUMMARIZE_TRANSCRIPT_MARKER)) {
        summarizeRequests += 1;
        lifetime.abort();
        return new Response("upstream gave way", { status: 500 });
      }
      return await physical.execute(request);
    },
    memoryEnabled: true,
    memoryDefaults: { mode: "mixC", blockSize: MEMORY_BACKFILL_BLOCK_SIZE, verbatimWindow: 0, maxTier: 0 },
    characters: [createCharacterSchema.parse({ handle: "iris", name: "iris", description: "iris keeps the ledger." })],
    transcript: memoryBackfillLines(8, "Earlier"),
  });
  const run = h.root.runAdmittedWorkload;
  if (run === undefined) {
    throw new Error("the composed root has no admitted-workload driver");
  }
  const job = await h.caller.workloads.start({ input: { kind: "memory-backfill", params: {} }, mode: "singular" });
  await run(job.id, lifetime.signal).catch(() => undefined);

  // Positive control: the batch reached the provider, so the cancel landed while it was in flight.
  expect(summarizeRequests).toBeGreaterThan(0);
  const faults = h.root.observability
    .logLines(LOG_SCAN_LIMIT)
    .map((line) => logRecordSchema.parse(JSON.parse(line)))
    .filter((record) => record.level === "error" && record.msg?.startsWith(ISOLATED_FAULT) === true);
  expect(faults).toHaveLength(0);
});
