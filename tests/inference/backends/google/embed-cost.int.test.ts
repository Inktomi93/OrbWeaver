// A Google embedding call records what it cost. `gemini-embedding-001` answers with no usage at all, so its charge is
// priced from the text it was sent and its token count stays unreported; `gemini-embedding-2` reports its count and the
// per-modality split, which the ledger keeps. Read through the owner's embedding-call history.
// @subject packages/inference/src/backends/google/embed.ts
// @subject packages/inference/src/backends/google/usage.ts
// Model ids: gemini-embedding-001 stays beside gemini-embedding-2: the first reports no usage and the second reports its count.
import type { EmbeddingCallRow } from "@orb/contracts/stats";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

const DIMS = 3072;
const REPORTED_TOKENS = 9;
// gemini-embedding-2's text rate on the reported count: $0.20 per 1M tokens.
const REPORTED_COST_USD = (REPORTED_TOKENS * 0.2) / 1_000_000;

/** Google's embed host: one vector per call, with the usage block `usage` when the model reports one. */
function embedHost(usage: unknown): typeof fetch {
  const embedding = { values: Array.from({ length: DIMS }, () => 0.01) };
  return () => Promise.resolve(Response.json({ embedding, ...(usage === undefined ? {} : { usageMetadata: usage }) }));
}

async function embedOnce(model: string, usage: unknown): Promise<EmbeddingCallRow> {
  await using root = await createRuntimeRoot({ providerFetch: embedHost(usage) });
  const connection = await wireConnection(root, { task: "embed", providerId: "google", model });
  await root.app.runtime.executor.embed({ signal: new AbortController().signal, connection, input: "a memory about the orb weaver" });
  const [call, ...others] = await root.services.stats.embeddingCalls(root.ownerId);
  expect(others).toEqual([]);
  return present(call);
}

test("a gemini-embedding-001 call with no reported usage is priced from its text, and its token count stays unreported", async () => {
  const call = await embedOnce("gemini-embedding-001", undefined);
  expect(call).toMatchObject({ totalTokens: null, tokenDetails: null, costProvenance: "estimated", outcome: "completed" });
  expect(call.costUsd).toBeGreaterThan(0);
});

test("a gemini-embedding-2 call records its reported count and the modality split it reports", async () => {
  const call = await embedOnce("gemini-embedding-2", {
    promptTokenCount: REPORTED_TOKENS,
    promptTokenDetails: [{ modality: "TEXT", tokenCount: REPORTED_TOKENS }],
  });
  expect(call).toMatchObject({ tokenDetails: { input: [{ modality: "text", tokens: REPORTED_TOKENS }] }, costProvenance: "estimated" });
  expect(call.costUsd).toBeCloseTo(REPORTED_COST_USD, 12);
});
