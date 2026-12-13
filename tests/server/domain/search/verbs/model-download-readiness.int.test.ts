// The first search on a box whose built-in models have never downloaded starts the download and answers at once with
// keyword matches flagged as downloading, instead of holding the request for the whole download. Only the model download
// transport is scripted: the kernel's Hub fetch records each request, then holds it open or fails it.
// @subject packages/server/src/domain/search/substrate/model-readiness.ts
// @subject packages/inference/src/backends/local-light/readiness.ts
// @subject packages/server/src/entry/boot/local-light-prefetch.ts
// @subject packages/server/src/domain/search/verbs/digests.ts
// @subject packages/server/src/domain/search/substrate/semantic-fallback.ts

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { LOCAL_LIGHT_SEED_ROWS } from "@orb/contracts/inference";
import type { SearchFallbackCause } from "@orb/contracts/search";
import { DEFAULT_MEMORY_DEFAULTS } from "@orb/contracts/settings";
import type { AdmittedFunder } from "@orb/kit/ids";
import { castId } from "@orb/kit/ids";
import { nonEmpty, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import { z } from "zod";

const SEEDED_ENCODER = LOCAL_LIGHT_SEED_ROWS[0].model;
/** A procedure's refusal: its tRPC code, and the domain error's code, which the wire carries as its reason. */
const refusalSchema = z.looseObject({ code: z.string(), cause: z.looseObject({ code: z.unknown().optional() }).optional() });
const FETCH_LOG = "hub-fetches.log";
// The model worker starts its own thread and loads the library before its first Hub request; a loaded box takes seconds.
const MODEL_WORKER_BUDGET_MS = 20_000;
const DOWNLOADING = { code: "OK", cause: "downloading" } as const;

/** How the scripted Hub answers: `hold` never answers, as a slow download; `fail` refuses every request. */
const HUB_REPLIES = ["hold", "fail"] as const;
type HubReply = (typeof HUB_REPLIES)[number];

// Delegates the library load to the real library; only the Hub transport is scripted, and it runs in the model worker.
function kernelSource(reply: HubReply): string {
  return `import { appendFileSync } from "node:fs";
const log = new URL(import.meta.url).searchParams.get("log");
export const loadTransformers = (nativeLoad) => nativeLoad();
export const fetch = (input) => {
  appendFileSync(log, (input instanceof Request ? input.url : String(input)) + "\\n");
  return ${reply === "hold" ? "new Promise(() => {})" : 'Promise.reject(new Error("scripted Hub refusal"))'};
};
`;
}

interface DownloadBox extends AsyncDisposable {
  readonly root: ServerTestHarness;
  readonly hubFetches: () => Promise<readonly string[]>;
}

/** A single-user root whose owner's search and rerank run on the seeded local-light models, with an empty model cache. */
async function downloadBox(reply: HubReply): Promise<DownloadBox> {
  await using construction = new AsyncDisposableStack();
  const kernelDirectory = await mkdtemp(join(tmpdir(), "orb-search-download-"));
  construction.defer(() => rm(kernelDirectory, { recursive: true, force: true }));
  const kernelPath = join(kernelDirectory, "hub-kernel.mjs");
  const logPath = join(kernelDirectory, FETCH_LOG);
  await writeFile(kernelPath, kernelSource(reply));
  await writeFile(logPath, "");
  const kernelUrl = pathToFileURL(kernelPath);
  kernelUrl.searchParams.set("log", logPath);
  const root = construction.use(await createServerHarness({ allowRemoteModels: true, modelKernelModule: kernelUrl.href }));
  await root.app.seedUserConnections(root.ownerId);
  const hubFetches = async (): Promise<readonly string[]> => (await readFile(logPath, "utf8")).split("\n").filter((line) => line !== "");
  const lifetime = construction.move();
  return { root, hubFetches, [Symbol.asyncDispose]: () => lifetime.disposeAsync() };
}

type SearchAnswer = { readonly code: string; readonly reason: string | undefined } | { readonly code: "OK"; readonly cause: SearchFallbackCause | undefined };

/** The owner's search through the composed tRPC router, read as the fallback cause it answered with (none when it was
 *  semantic), or as its refusal's code and the reason the wire carries. */
async function searchAsOwner(root: ServerTestHarness): Promise<SearchAnswer> {
  const caller = await root.internalCallerFor(root.ownerId);
  try {
    const result = await caller.search.search({ query: "a lighthouse keeper", over: "characters", scope: { kind: "owner" }, topN: 5, rerank: false });
    return { code: "OK", cause: result.retrieval === "keyword" ? result.cause : undefined };
  } catch (error) {
    const refusal = refusalSchema.parse(error);
    return { code: refusal.code, reason: typeof refusal.cause?.code === "string" ? refusal.cause.code : undefined };
  }
}

test("the first search starts the encoder's download and answers keyword matches as downloading at once, and a second search starts no second download", {
  tags: ["slow"],
}, async () => {
  await using box = await downloadBox("hold");
  // Control: nothing has asked for a model yet, so nothing has downloaded.
  expect(await box.hubFetches()).toEqual([]);

  expect(await searchAsOwner(box.root)).toEqual(DOWNLOADING);
  await expect.poll(async () => (await box.hubFetches()).length, { timeout: MODEL_WORKER_BUDGET_MS }).toBeGreaterThan(0);
  const started = await box.hubFetches();
  expect(nonEmpty(started).every((url) => url.includes(SEEDED_ENCODER))).toBe(true);

  expect(await searchAsOwner(box.root)).toEqual(DOWNLOADING);
  expect(await box.hubFetches()).toEqual(started);
});

test("a download that fails stops answering downloading: the next search meets the load's own error as the model unavailable", {
  tags: ["slow"],
}, async () => {
  await using box = await downloadBox("fail");
  expect(await searchAsOwner(box.root)).toEqual(DOWNLOADING);
  let met: SearchAnswer | undefined;
  await expect
    .poll(
      async () => {
        met = await searchAsOwner(box.root);
        return met;
      },
      { timeout: MODEL_WORKER_BUDGET_MS },
    )
    .not.toEqual(DOWNLOADING);
  // The search ran on the failed load and met that load's error: keyword matches as the model unavailable.
  expect(present(met)).toEqual({ code: "OK", cause: "unavailable" });
  expect((await box.hubFetches()).length).toBeGreaterThan(0);
});

test("a chat recall's digest search says the encoder is downloading, then waits on that download instead of refusing", {
  tags: ["slow"],
}, async () => {
  await using box = await downloadBox("hold");
  const owner = await box.root.principalFor(box.root.ownerId);
  const room = await box.root.services.chat.startChat({ principal: owner, characterIds: [], opening: "none" });
  const cancel = new AbortController();
  let downloadingTold = 0;
  let settled = false;
  const recall = box.root.services.search
    .digests(
      {
        ownerId: castId<AdmittedFunder>(box.root.ownerId),
        scope: { chat: room.chat.id },
        queryText: "the lighthouse at dusk",
        mode: "mixB",
        keywordMatch: DEFAULT_MEMORY_DEFAULTS.keywordMatch,
        minScore: DEFAULT_MEMORY_DEFAULTS.minScore,
        retrieveK: DEFAULT_MEMORY_DEFAULTS.retrieveK,
        rerankTo: DEFAULT_MEMORY_DEFAULTS.rerankTo,
        signal: cancel.signal,
      },
      {
        onRerankUnavailable: () => undefined,
        onModelDownloading: () => {
          downloadingTold += 1;
        },
      },
    )
    .finally(() => {
      settled = true;
    });
  await expect.poll(() => downloadingTold, { timeout: MODEL_WORKER_BUDGET_MS }).toBe(1);
  await expect.poll(async () => (await box.hubFetches()).length, { timeout: MODEL_WORKER_BUDGET_MS }).toBeGreaterThan(0);
  // Told once, and still waiting on the download: a recall never answers with the search's downloading refusal.
  expect({ downloadingTold, settled }).toEqual({ downloadingTold: 1, settled: false });
  // Ending the turn ends the wait: the recall refuses as cancelled, not with a download error.
  cancel.abort();
  await expect(recall).rejects.toMatchObject({ kind: "aborted" });
});
