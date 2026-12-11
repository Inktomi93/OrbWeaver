// The built-in models download on their first need from any consumer, through one load the search can report: turning
// memory on starts the download, a background index job waits on the one download it started while a search answers at
// once with keyword matches flagged as indexing, and a download that fails after writing part of the model downloads
// again as downloading rather than holding the search. Only the model download transport is scripted: the kernel's Hub
// fetch records each request, may lay down the model's folder the way a download's first file would, then holds the
// request open or fails it.
// @subject packages/server/src/entry/boot/local-light-prefetch.ts
// @subject packages/inference/src/backends/local-light/readiness.ts
// @subject packages/server/src/domain/settings/verbs/update-user-settings-section.ts
// @subject packages/server/src/domain/search/substrate/semantic-fallback.ts

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { LOCAL_LIGHT_SEED_ROWS } from "@orb/contracts/inference";
import type { SearchFallbackCause } from "@orb/contracts/search";
import { nonEmpty } from "@orb/testkit/iso";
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

/** How the scripted Hub answers. `hold` never answers. `partial` lays down the model's folder, as a download's first
 *  file would, and holds. `partial-then-fail` lays it down and fails the first request, then holds every later one. */
const HUB_REPLIES = ["hold", "partial", "partial-then-fail"] as const;
type HubReply = (typeof HUB_REPLIES)[number];

// Delegates the library load to the real library, and reads the model folder from the library's own cache setting.
function kernelSource(reply: HubReply): string {
  return `import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const log = new URL(import.meta.url).searchParams.get("log");
let library;
let requests = 0;
export const loadTransformers = async (nativeLoad) => {
  library = await nativeLoad();
  return library;
};
export const fetch = (input) => {
  const url = input instanceof Request ? input.url : String(input);
  appendFileSync(log, url + "\\n");
  requests += 1;
  if (${JSON.stringify(reply)} !== "hold") {
    const [, org, name] = new URL(url).pathname.split("/");
    // The model cache is set on the library after it loads, so it is read per request.
    const folder = join(library.env.cacheDir, org, name);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "config.json"), "{");
  }
  if (${JSON.stringify(reply)} === "partial-then-fail" && requests === 1) {
    return Promise.reject(new Error("scripted Hub drop"));
  }
  return new Promise(() => {});
};
`;
}

interface DownloadBox extends AsyncDisposable {
  readonly root: ServerTestHarness;
  readonly hubFetches: () => Promise<readonly string[]>;
}

/** A single-user root whose owner's models are the seeded local-light ones, with an empty model cache. */
async function downloadBox(reply: HubReply, startJobs?: false): Promise<DownloadBox> {
  await using construction = new AsyncDisposableStack();
  const kernelDirectory = await mkdtemp(join(tmpdir(), "orb-first-use-"));
  construction.defer(() => rm(kernelDirectory, { recursive: true, force: true }));
  const kernelPath = join(kernelDirectory, "hub-kernel.mjs");
  const logPath = join(kernelDirectory, FETCH_LOG);
  await writeFile(kernelPath, kernelSource(reply));
  await writeFile(logPath, "");
  const kernelUrl = pathToFileURL(kernelPath);
  kernelUrl.searchParams.set("log", logPath);
  const root = construction.use(
    await createServerHarness({ allowRemoteModels: true, modelKernelModule: kernelUrl.href, ...(startJobs === undefined ? {} : { startJobs }) }),
  );
  await root.app.seedUserConnections(root.ownerId);
  const hubFetches = async (): Promise<readonly string[]> => (await readFile(logPath, "utf8")).split("\n").filter((line) => line !== "");
  const lifetime = construction.move();
  return { root, hubFetches, [Symbol.asyncDispose]: () => lifetime.disposeAsync() };
}

/** A refusal's code and reason, or the answer's retrieval and, for keyword matches, their cause and the card names. */
type SearchAnswer =
  | { readonly code: string; readonly reason: string | undefined }
  | { readonly code: "OK"; readonly retrieval: "semantic" }
  | { readonly code: "OK"; readonly retrieval: "keyword"; readonly cause: SearchFallbackCause; readonly names: readonly string[] }
  | "pending";

/** Start the owner's search through the composed tRPC router; `answer()` reads `pending` until it settles. */
async function startSearch(root: ServerTestHarness): Promise<{ readonly answer: () => SearchAnswer }> {
  const caller = await root.internalCallerFor(root.ownerId);
  let answer: SearchAnswer = "pending";
  void caller.search.search({ query: "a lighthouse keeper", over: "characters", scope: { kind: "owner" }, topN: 5, rerank: false }).then(
    (result) => {
      answer =
        result.retrieval === "keyword"
          ? { code: "OK", retrieval: "keyword", cause: result.cause, names: result.hits.map((hit) => hit.name) }
          : { code: "OK", retrieval: "semantic" };
    },
    (error: unknown) => {
      const refusal = refusalSchema.parse(error);
      answer = { code: refusal.code, reason: typeof refusal.cause?.code === "string" ? refusal.cause.code : undefined };
    },
  );
  return { answer: () => answer };
}

/** The owner's search, waited for within the model budget; a search held by a download stays `pending`. */
async function searchAsOwner(root: ServerTestHarness): Promise<SearchAnswer> {
  const search = await startSearch(root);
  await expect.poll(search.answer, { timeout: MODEL_WORKER_BUDGET_MS }).not.toBe("pending");
  return search.answer();
}

/** Keyword matches while the encoder downloads; the owner's library holds no card, so nothing matches. */
const DOWNLOADING = { code: "OK", retrieval: "keyword", cause: "downloading", names: [] } as const;

test("turning memory on starts the encoder's download at once, before any search or recall", { tags: ["slow"] }, async () => {
  await using box = await downloadBox("hold");
  const caller = await box.root.internalCallerFor(box.root.ownerId);
  // Control: a settings write that leaves memory off starts nothing.
  await caller.settings.updateUserSettingsSection({ section: "memory", patch: { enabled: false } });
  expect(await box.hubFetches()).toEqual([]);

  await caller.settings.updateUserSettingsSection({ section: "memory", patch: { enabled: true } });
  await expect.poll(async () => (await box.hubFetches()).length, { timeout: MODEL_WORKER_BUDGET_MS }).toBeGreaterThan(0);
  expect(nonEmpty(await box.hubFetches())[0]).toContain(SEEDED_ENCODER);
  // The search that follows meets the warm-up's download rather than starting one.
  const started = await box.hubFetches();
  expect(await searchAsOwner(box.root)).toEqual(DOWNLOADING);
  expect(await box.hubFetches()).toEqual(started);
});

test("an index job waits out the encoder's download it started, and a search meanwhile answers at once and starts no second one", {
  tags: ["slow"],
}, async () => {
  // The harness runs the admitted job itself, so nothing but this job reaches the model before the search.
  await using box = await downloadBox("partial", false);
  const caller = await box.root.internalCallerFor(box.root.ownerId);
  const runAdmitted = box.root.runAdmittedWorkload;
  if (runAdmitted === undefined) {
    throw new Error("a root with its jobs stopped runs admitted workloads itself");
  }
  // The text index job embeds the owner's card in the background, which loads the encoder before anyone searches.
  await caller.character.create({ input: { handle: "lantern", name: "Lantern", description: "A keeper of the outer light." } });
  const job = await caller.workloads.start({ input: { kind: "index", params: { source: "text" } }, mode: "singular" });
  const stopJob = new AbortController();
  // The job waits on the held download until the case ends; its cancel at teardown is the only way it settles.
  const jobRun = runAdmitted(job.id, stopJob.signal).catch((error: unknown) => {
    if (!stopJob.signal.aborted) {
      throw error instanceof Error ? error : new Error(String(error));
    }
  });
  await expect.poll(async () => (await box.hubFetches()).length, { timeout: MODEL_WORKER_BUDGET_MS }).toBeGreaterThan(0);
  const started = await box.hubFetches();
  expect(nonEmpty(started).every((url) => url.includes(SEEDED_ENCODER))).toBe(true);

  // A search while the job builds the space answers at once with keyword matches flagged as indexing, and starts no second download.
  expect(await searchAsOwner(box.root)).toEqual({ code: "OK", retrieval: "keyword", cause: "indexing", names: ["Lantern"] });
  expect(await box.hubFetches()).toEqual(started);
  // The job waits on the download rather than failing on it.
  expect(await caller.workloads.get({ id: job.id })).toMatchObject({ status: "running" });
  stopJob.abort();
  await jobRun;
});

test("a download that fails after writing part of the model downloads again as downloading, and never holds a search", {
  tags: ["slow"],
}, async () => {
  await using box = await downloadBox("partial-then-fail");
  expect(await searchAsOwner(box.root)).toEqual(DOWNLOADING);
  // The failed load is told once: a search meets its error, answered as the model unavailable, instead of a downloading
  // answer that never ends.
  await expect
    .poll(async () => await searchAsOwner(box.root), { timeout: MODEL_WORKER_BUDGET_MS })
    .toEqual({ code: "OK", retrieval: "keyword", cause: "unavailable", names: [] });
  // The next search starts a fresh download over the partial folder and answers downloading, not a held request.
  expect(await searchAsOwner(box.root)).toEqual(DOWNLOADING);
  expect((await box.hubFetches()).length).toBeGreaterThan(1);
});
