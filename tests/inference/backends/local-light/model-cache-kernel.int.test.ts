// The local-light model cache runs inside a worker thread, so only the kernel harness reaches it: the real worker, the
// real cache and the real task layer run over a scripted transformers library that records what the worker asked of it.
// Each case reads a value the caller sees (a vector, a refusal) or the record the library kept (a load, a disposal).
// @subject packages/inference/src/backends/local-light/model-cache.ts
// @subject packages/inference/src/backends/local-light/tasks.ts
// @subject packages/inference/src/backends/local-light/scheduled-cache.ts
// @subject packages/inference/src/backends/local-light/worker-cache.ts
// @subject packages/inference/src/backends/local-light/readiness.ts
// @subject packages/server/src/entry/boot/local-light-prefetch.ts

import { watch } from "node:fs";
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { LOCAL_LIGHT_SEED_ROWS, LOCAL_TEXT_ENCODING, modelIdSchema } from "@orb/contracts/inference";
import type { Resolved } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import type { ServerHarnessOptions, ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import { ownedTempDir, resolvedFor } from "@orb/testkit/node/helpers";
import { INFERENCE_QUEUE_FULL_MESSAGE } from "#inference/backends/local-light/local-light-copy.ts";

// The scripted library answers by the first segment of the model id: `ok` embeds the vector 3,4 and zeros; `ints` answers an
// integer tensor; `empty` answers a tensor with no columns; `blank` answers no embedding output; `nomap` answers no output map; `fail` refuses to load;
// `gpufail` refuses to load on any device but the CPU; `crash` ends the worker thread inside the load. Each load also records the device and thread budget it was asked for.
// A load that succeeds lays down the model's folder in the library's cache. `hold` embeds the unit vector at the text's length and records each run's start and end; a text holding HOLD blocks
// its worker thread inside the run, as native inference does, until the case writes the release file. Each run also
// records the worker thread it ran on.
function kernelSource(recordPath: string, width: number): string {
  return `import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { threadId } from "node:worker_threads";
const RECORD = ${JSON.stringify(recordPath)};
const WIDTH = ${String(width)};
const WINDOW = ${String(LOCAL_TEXT_ENCODING.maxTokens)};
const note = (line) => appendFileSync(RECORD, line + "\\n");
const RELEASE = RECORD + ".release";
const nap = new Int32Array(new SharedArrayBuffer(4));
// The text the worker's processor read last: a worker runs one text pass at a time, so it is the one its model runs on.
let lastText = "";
export const loadTransformers = async (nativeLoad) => {
  const library = await nativeLoad();
  const { Tensor } = library;
  class ScriptedProcessor {
    static async from_pretrained(id) {
      note("processor:load:" + id);
      return async (texts) => {
        lastText = texts[0];
        note("processor:text:" + texts[0]);
        // A text is as many tokens as it has characters, except the two the cases use to state a refused shape: a lone "x" counted past the window, and two rows for one text.
        const length = texts[0] === "x" ? WINDOW + 1 : Math.max(1, texts[0].length);
        const rows = texts[0] === "two rows" ? 2 : 1;
        return { input_ids: new Tensor("int64", new BigInt64Array(rows * length), [rows, length]) };
      };
    }
  }
  const outputs = {
    ok: () => ({ ["text_embeddings"]: new Tensor("float32", Float32Array.from({ length: WIDTH }, (_, at) => [3, 4][at] ?? 0), [1, WIDTH]) }),
    ints: () => ({ ["text_embeddings"]: new Tensor("int64", BigInt64Array.from({ length: WIDTH }, (_, at) => BigInt([3, 4][at] ?? 0)), [1, WIDTH]) }),
    blank: () => ({}),
    empty: () => ({ ["text_embeddings"]: new Tensor("float32", new Float32Array(0), [1, 0]) }),
    nomap: () => null,
    hold: () => {
      const text = lastText;
      note("hold:start:" + text);
      note("hold:thread:" + threadId + ":" + text);
      while (text.includes("HOLD") && !existsSync(RELEASE)) {
        Atomics.wait(nap, 0, 0, 5);
      }
      note("hold:end:" + text);
      return { ["text_embeddings"]: new Tensor("float32", Float32Array.from({ length: WIDTH }, (_, at) => (at === text.length % WIDTH ? 1 : 0)), [1, WIDTH]) };
    },
  };
  class ScriptedModel {
    static async from_pretrained(id, options) {
      note("model:load:" + id);
      note("model:options:" + id + ":" + options.device + ":" + options.session_options.intraOpNumThreads);
      const [kind] = id.split("/");
      if (kind === "fail") {
        throw new Error("scripted load failure of " + id);
      }
      if (kind === "crash") {
        process.exit(3);
      }
      if (kind === "gpufail" && options.device !== "cpu") {
        throw new Error("scripted device failure of " + id + " on " + options.device);
      }
      // A load that succeeds leaves the model's files in the library's cache, as a download does.
      mkdirSync(join(library.env.cacheDir, id), { recursive: true });
      writeFileSync(join(library.env.cacheDir, id, "model.onnx"), "");
      const model = async () => {
        note("model:run:" + id);
        return (outputs[kind] ?? outputs.ok)();
      };
      model.config = {};
      model.dispose = async () => note("model:dispose:" + id);
      return model;
    }
  }
  return { ...library, AutoModel: ScriptedModel, AutoProcessor: ScriptedProcessor };
};
export const fetch = () => Promise.reject(new Error("the scripted kernel never fetches"));
`;
}

interface Scripted {
  readonly root: ServerTestHarness;
  readonly connection: Resolved<"embed">;
  readonly embed: (
    model: string,
    input: readonly string[],
    more?: { readonly dimensions?: number; readonly instruction?: string },
  ) => ReturnType<ServerTestHarness["app"]["runtime"]["executor"]["embed"]>;
  readonly record: () => Promise<readonly string[]>;
  /** Resolves when the worker has recorded `line`, on the record file's own change events. */
  readonly recorded: (line: string) => Promise<void>;
  /** Let every `hold` run the kernel is blocking finish. */
  readonly release: () => Promise<void>;
  /** How wide the connection's space is, which every scripted vector matches. */
  readonly width: number;
}

// These cases prove one worker's cache, so the record holds one worker's lines; the query worker's cases below state it on.
const ONE_WORKER = { ["LOCAL_LIGHT_QUERY_WORKER"]: "off" } as const;

async function scripted(construction: AsyncDisposableStack, env: ServerHarnessOptions["env"] = ONE_WORKER): Promise<Scripted> {
  const directory = await ownedTempDir(construction, "orb-model-cache-kernel-");
  const recordPath = join(directory, "record.log");
  const kernelPath = join(directory, "kernel.mjs");
  await writeFile(recordPath, "");
  const root = construction.use(await createServerHarness({ logLevel: "error", modelKernelModule: pathToFileURL(kernelPath).href, env }));
  const release = (): Promise<void> => writeFile(`${recordPath}.release`, "");
  // A case that fails while a run is held still lets it finish, so the root's shutdown is not left waiting on the worker.
  construction.defer(release);
  await root.app.seedUserConnections(root.ownerId);
  const resolved = await (await root.roleClientsFor(root.ownerId)).resolved("embed", new AbortController().signal);
  if (resolved === null) {
    throw new Error("the seeded owner resolved no embed connection");
  }
  const connection: Resolved<"embed"> = resolvedFor(resolved, "embed");
  if (connection.capability.kind !== "embedding") {
    throw new Error("the seeded embed connection did not resolve an embedding capability");
  }
  // The worker loads the kernel at its first call, so the file may be written after the root exists. The scripted
  // vectors are as wide as the connection's own space, so no case is refused for a width it did not mean to test.
  await writeFile(kernelPath, kernelSource(recordPath, connection.capability.embedding.dims));
  const record = async (): Promise<readonly string[]> => (await readFile(recordPath, "utf8")).split("\n").filter((line) => line.length > 0);
  return {
    root,
    connection,
    embed: (model, input, more = {}) =>
      root.app.runtime.executor.embed({
        connection: { ...connection, model: modelIdSchema.parse(model) },
        input: [...input],
        signal: new AbortController().signal,
        ...more,
      }),
    width: connection.capability.embedding.dims,
    record,
    recorded: async (line): Promise<void> => {
      const seen = Promise.withResolvers<void>();
      const look = (): void => {
        record().then((lines) => {
          if (lines.includes(line)) {
            seen.resolve();
          }
        }, seen.reject);
      };
      // The watcher exists before the first look, so a line written between the two still raises an event.
      const watcher = watch(recordPath, look);
      try {
        look();
        await seen.promise;
      } finally {
        watcher.close();
      }
    },
    release,
  };
}

const loadsOf = (lines: readonly string[], prefix: string, model: string): number => lines.filter((line) => line === `${prefix}:load:${model}`).length;

test("an embed returns unit vectors in input order, null for a blank input, and the cut a requested width states", async () => {
  await using construction = new AsyncDisposableStack();
  const { embed, width } = await scripted(construction);
  const all = await embed("ok/model-a", ["first", "   ", "second"]);
  // The model answers 3,4 and zeros for every text: its unit vector is 0.6,0.8 and zeros, as wide as the space.
  const shape = all.vectors.map((vector) => (vector === null ? null : { length: vector.length, head: [...vector.slice(0, 3)] }));
  expect(shape).toEqual([
    { length: width, head: [expect.closeTo(0.6, 6), expect.closeTo(0.8, 6), 0] },
    null,
    { length: width, head: [expect.closeTo(0.6, 6), expect.closeTo(0.8, 6), 0] },
  ]);
  // A shorter width cuts the raw vector first and normalizes the cut: 3,4 is 0.6,0.8.
  const cut = await embed("ok/model-a", ["first"], { dimensions: 2 });
  expect(cut.vectors.map((vector) => (vector === null ? null : [...vector]))).toEqual([[expect.closeTo(0.6, 6), expect.closeTo(0.8, 6)]]);
  // A wider one is refused: padding would invent coordinates the model never emitted.
  await expect(embed("ok/model-a", ["first"], { dimensions: width + 1 })).rejects.toMatchObject({
    kind: "invalid",
    retryable: false,
    width: { stated: width + 1, measured: width },
  });
});

test("an instruction is joined before the text the model's processor reads", async () => {
  await using construction = new AsyncDisposableStack();
  const { embed, record } = await scripted(construction);
  await embed("ok/model-b", ["a lighthouse"], { instruction: "Represent this:" });
  expect((await record()).filter((line) => line.startsWith("processor:text:"))).toEqual(["processor:text:Represent this: a lighthouse"]);
});

test.for([
  { model: "ints/model-c", message: /integer tensor where float embeddings\/logits were expected/u },
  { model: "blank/model-c", message: /produced no "text_embeddings" output tensor/u },
  { model: "empty/model-c", message: /singleton text pass returned the wrong vector count/u },
  { model: "nomap/model-c", message: /model returned no output map/u },
])("a model that answers wrongly is refused by name: $model", async ({ model, message }) => {
  await using construction = new AsyncDisposableStack();
  const { embed } = await scripted(construction);
  await expect(embed(model, ["a lighthouse keeper"])).rejects.toMatchObject({ kind: "server", retryable: false, message: expect.stringMatching(message) });
  // The control: the same call on a model that answers rightly passes, so the refusal came from the model's answer.
  await expect(embed("ok/model-c", ["a lighthouse keeper"])).resolves.toMatchObject({ vectors: [expect.anything()] });
});

test("concurrent embeds of one model share one load, and a later one loads nothing", async () => {
  await using construction = new AsyncDisposableStack();
  const { embed, record } = await scripted(construction);
  await Promise.all([embed("ok/model-d", ["one"]), embed("ok/model-d", ["two"]), embed("ok/model-d", ["three"])]);
  const afterBurst = await record();
  expect({ model: loadsOf(afterBurst, "model", "ok/model-d"), processor: loadsOf(afterBurst, "processor", "ok/model-d") }).toEqual({ model: 1, processor: 1 });
  await embed("ok/model-d", ["four"]);
  expect(loadsOf(await record(), "model", "ok/model-d")).toBe(1);
});

test("a load that failed is retried by the next call and read as unavailable until one succeeds", async () => {
  await using construction = new AsyncDisposableStack();
  const { embed, record, root, connection } = await scripted(construction);
  const failing = { ...connection, model: modelIdSchema.parse("fail/model-e") };
  expect(root.app.runtime.loadVerdict(failing)).toEqual({ available: true });
  await expect(embed("fail/model-e", ["one"])).rejects.toMatchObject({ message: expect.stringContaining("scripted load failure of fail/model-e") });
  await expect(embed("fail/model-e", ["two"])).rejects.toMatchObject({ message: expect.stringContaining("scripted load failure of fail/model-e") });
  // Two calls, two loads: a rejection is never the cached answer.
  expect(loadsOf(await record(), "model", "fail/model-e")).toBe(2);
  expect(root.app.runtime.loadVerdict(failing)).toEqual({ available: false, cause: "model-load-failed" });
});

test("a fifth model evicts the oldest, which is disposed once nothing holds it and loads again when asked for", async () => {
  await using construction = new AsyncDisposableStack();
  const { embed, record } = await scripted(construction);
  const ids = ["ok/model-f1", "ok/model-f2", "ok/model-f3", "ok/model-f4", "ok/model-f5"];
  for (const id of ids) {
    await embed(id, ["text"]);
  }
  await expect.poll(async () => (await record()).filter((line) => line.startsWith("model:dispose:"))).toEqual(["model:dispose:ok/model-f1"]);
  await embed("ok/model-f2", ["text"]);
  expect(loadsOf(await record(), "model", "ok/model-f2")).toBe(1);
  await embed("ok/model-f1", ["text"]);
  expect(loadsOf(await record(), "model", "ok/model-f1")).toBe(2);
});

test("the sixty-fifth call queued behind a running load is refused as a full queue, and the others are served", async () => {
  await using construction = new AsyncDisposableStack();
  const { embed } = await scripted(construction);
  const outcomes = await Promise.allSettled(Array.from({ length: 65 }, (_, index) => embed("ok/model-g", [`text ${String(index)}`])));
  const refused = outcomes.filter((outcome) => outcome.status === "rejected");
  expect(refused.map((outcome): unknown => outcome.reason)).toEqual([
    expect.objectContaining({ kind: "server", retryable: true, message: INFERENCE_QUEUE_FULL_MESSAGE }),
  ]);
  expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(64);
});

const optionsOf = (lines: readonly string[], model: string): readonly string[] =>
  lines.filter((line) => line.startsWith(`model:options:${model}:`)).map((line) => line.slice(`model:options:${model}:`.length));

// The thread budget is the CPUs the process may use, narrowed by every cgroup quota from its own group up to the mount's
// root, then halved by the default share and floored at one. Each case states the host as files, and the thread count the
// model's session is asked for.
const CGROUP_ROOT = "sys/fs/cgroup";
const HOST_CASES = [
  { name: "no quota file leaves the budget at the CPUs the process may use", affinity: 8, quotas: {}, threads: 4 },
  {
    name: "a quota on the process's own group narrows it",
    affinity: 8,
    quotas: { [`${CGROUP_ROOT}/orb/cpu.max`]: "600000 100000" },
    threads: 3,
  },
  {
    name: "an ancestor's quota narrows a group that states none",
    affinity: 8,
    quotas: { [`${CGROUP_ROOT}/orb/cpu.max`]: "max 100000", [`${CGROUP_ROOT}/cpu.max`]: "400000 100000" },
    threads: 2,
  },
  { name: "a single CPU still gets one thread", affinity: 1, quotas: {}, threads: 1 },
] satisfies readonly { name: string; affinity: number; quotas: Record<string, string>; threads: number }[];

test.for(HOST_CASES)("the model session's thread count reads the host: $name", async ({ affinity, quotas, threads }) => {
  await using construction = new AsyncDisposableStack();
  const fsRoot = await ownedTempDir(construction, "orb-cpu-host-");
  const files: Record<string, string> = {
    "proc/self/cgroup": "0::/orb\n",
    "proc/self/mountinfo": "29 24 0:26 / /sys/fs/cgroup rw - cgroup2 cgroup2 rw\n",
    ...quotas,
  };
  for (const [path, content] of Object.entries(files)) {
    await mkdir(join(fsRoot, path, ".."), { recursive: true });
    await writeFile(join(fsRoot, path), content);
  }
  const { embed, record } = await scripted(construction, { ...ONE_WORKER, ["LOCAL_LIGHT_CPU_COUNT"]: String(affinity), ["LOCAL_LIGHT_CGROUP_ROOT"]: fsRoot });
  await embed("ok/model-h", ["text"]);
  expect(optionsOf(await record(), "ok/model-h")).toEqual([`cpu:${String(threads)}`]);
});

test("a load that fails on the stated device is retried once on the CPU, and a model that fails there too is the call's error", async () => {
  await using construction = new AsyncDisposableStack();
  const { embed, record } = await scripted(construction, { ...ONE_WORKER, ["LOCAL_LIGHT_DEVICE"]: "cuda" });
  await expect(embed("gpufail/model-i", ["text"])).resolves.toMatchObject({ vectors: [expect.anything()] });
  expect(optionsOf(await record(), "gpufail/model-i").map((line) => line.split(":")[0])).toEqual(["cuda", "cpu"]);
  // The control: a model that loads on the stated device loads once, there.
  await embed("ok/model-i", ["text"]);
  expect(optionsOf(await record(), "ok/model-i").map((line) => line.split(":")[0])).toEqual(["cuda"]);
  // A model that fails on both devices is retried the once, then it is the call's error.
  await expect(embed("fail/model-i", ["text"])).rejects.toMatchObject({ message: expect.stringContaining("scripted load failure of fail/model-i") });
  expect(optionsOf(await record(), "fail/model-i").map((line) => line.split(":")[0])).toEqual(["cuda", "cpu"]);
});

// A text the processor counts past the native window is cut into pieces that each fit, so no text is silently truncated:
// the pieces rejoin to the whole text, every piece is counted inside the window, and the model ran once per piece.
test("a text past the native window is embedded in lossless pieces that each fit it", async () => {
  await using construction = new AsyncDisposableStack();
  const { embed, record } = await scripted(construction);
  const text = Array.from({ length: 3000 }, (_, at) => `word${String(at)}`).join(" ");
  expect(text.length).toBeGreaterThan(LOCAL_TEXT_ENCODING.maxTokens);
  const { vectors } = await embed("ok/model-j", [text]);
  const lines = await record();
  // A piece the processor counts inside the window is the one the model runs on, so it is the processor line the run follows.
  const pieces = lines.flatMap((line, at) =>
    line.startsWith("processor:text:") && lines[at + 1] === "model:run:ok/model-j" ? [line.slice("processor:text:".length)] : [],
  );
  expect(pieces.join("")).toBe(text);
  expect(pieces.length).toBeGreaterThan(1);
  expect(Math.max(...pieces.map((piece) => piece.length))).toBeLessThanOrEqual(LOCAL_TEXT_ENCODING.maxTokens);
  // The windows' mean is renormalized: three-four vectors per piece stay the unit 0.6, 0.8.
  expect(vectors.map((vector) => (vector === null ? null : [...vector.slice(0, 2)]))).toEqual([[expect.closeTo(0.6, 6), expect.closeTo(0.8, 6)]]);
});

test("a text whose token shape cannot be windowed is refused by kind", async () => {
  await using construction = new AsyncDisposableStack();
  const { embed } = await scripted(construction);
  // More than one row for a single text is not a window the cache can read; one token past the window with nothing to split is not one it can cut.
  await expect(embed("ok/model-k", ["two rows"])).rejects.toMatchObject({ kind: "server", retryable: false });
  await expect(embed("ok/model-k", ["x"])).rejects.toMatchObject({ kind: "invalid", retryable: false });
  // The control: a short text on the same model is windowed whole.
  await expect(embed("ok/model-k", ["short"])).resolves.toMatchObject({ vectors: [expect.anything()] });
});

test("a worker lost inside a load fails the call as a retryable fault, and the next call starts a fresh worker", async () => {
  await using construction = new AsyncDisposableStack();
  const { embed } = await scripted(construction);
  await expect(embed("crash/model-l", ["text"])).rejects.toMatchObject({ kind: "server", retryable: true });
  await expect(embed("ok/model-l", ["text"])).resolves.toMatchObject({ vectors: [expect.anything()] });
});

test("a call after the worker is settled for shutdown is refused as aborted, and the same call ran before", async () => {
  await using construction = new AsyncDisposableStack();
  const { embed, root } = await scripted(construction);
  await expect(embed("ok/model-m", ["text"])).resolves.toMatchObject({ vectors: [expect.anything()] });
  await root.app.runtime.localLight.settle();
  await expect(embed("ok/model-n", ["text"])).rejects.toMatchObject({ kind: "aborted", retryable: false });
});

// The `hold` model's vector for a text: the unit vector at the text's length, so a caller handed another caller's row is seen.
function heldVector(text: string, width: number): number[] {
  return Array.from({ length: width }, (_, at) => (at === text.length % width ? 1 : 0));
}

const asRows = (vectors: readonly (Float32Array | null)[]): (number[] | null)[] => vectors.map((vector) => (vector === null ? null : [...vector]));

const QUERY_WORKER_ON = { ["LOCAL_LIGHT_QUERY_WORKER"]: "on" } as const;
const HOLD_MODEL = modelIdSchema.parse("hold/model-q");
// The query worker starts its own thread and loads the library before its first call.
const QUERY_WORKER_BUDGET_MS = 10_000;

test("with the query worker, a query embed returns while an indexing call is held inside the model, and each caller gets its own vectors", {
  timeout: 3 * QUERY_WORKER_BUDGET_MS,
}, async () => {
  await using construction = new AsyncDisposableStack();
  const { root, connection, embed, record, recorded, release, width } = await scripted(construction, QUERY_WORKER_ON);
  const queryEmbed = (text: string): ReturnType<typeof root.app.runtime.executor.embed> =>
    root.app.runtime.executor.embed({
      connection: { ...connection, model: HOLD_MODEL },
      input: [text],
      inputType: "query",
      signal: new AbortController().signal,
    });
  const threadOf = async (text: string): Promise<string | undefined> =>
    (await record()).findLast((line) => line.startsWith("hold:thread:") && line.endsWith(`:${text}`))?.split(":")[2];
  // The first load puts the encoder on the shared worker; the query worker loads its copy after it.
  await embed(HOLD_MODEL, ["a warm card"]);
  await expect
    .poll(
      async () => {
        await queryEmbed("a probe");
        return (await threadOf("a probe")) !== (await threadOf("a warm card"));
      },
      { timeout: QUERY_WORKER_BUDGET_MS },
    )
    .toBe(true);
  const heldCard = "HOLD the first card";
  const cards = [heldCard, "a second card"];
  const indexed = embed(HOLD_MODEL, cards);
  await recorded(`hold:start:${heldCard}`);
  let queried: Awaited<ReturnType<typeof root.app.runtime.executor.embed>> | undefined;
  const querying = queryEmbed("a lighthouse").then((result) => {
    queried = result;
  });
  await expect.poll(() => queried, { timeout: QUERY_WORKER_BUDGET_MS }).toBeDefined();
  // The indexing call is still inside the model: the query did not wait for it.
  expect(await record()).not.toContain(`hold:end:${heldCard}`);
  expect(asRows(queried?.vectors ?? [])).toEqual([heldVector("a lighthouse", width)]);
  await querying;
  expect(await threadOf("a lighthouse")).not.toBe(await threadOf(heldCard));
  await release();
  expect(asRows((await indexed).vectors)).toEqual(cards.map((card) => heldVector(card, width)));
});

test("with the query worker, the first query before its copy of the encoder loads runs on the shared worker, behind one load", {
  timeout: 3 * QUERY_WORKER_BUDGET_MS,
}, async () => {
  await using construction = new AsyncDisposableStack();
  const { record, root, connection, embed, width } = await scripted(construction, QUERY_WORKER_ON);
  const first = await root.app.runtime.executor.embed({
    connection: { ...connection, model: HOLD_MODEL },
    input: ["the first query"],
    inputType: "query",
    signal: new AbortController().signal,
  });
  expect(asRows(first.vectors)).toEqual([heldVector("the first query", width)]);
  // A document embed always runs on the shared worker: the first query ran on that same thread.
  await embed(HOLD_MODEL, ["a document"]);
  const threads = (await record()).filter((line) => line.startsWith("hold:thread:")).map((line) => line.split(":")[2]);
  expect(threads).toHaveLength(2);
  expect(threads[0]).toBe(threads[1]);
  // The query worker still loads its copy, after the shared worker's load.
  await expect.poll(async () => loadsOf(await record(), "model", HOLD_MODEL), { timeout: QUERY_WORKER_BUDGET_MS }).toBe(2);
});

test("on the shared worker alone, a query waits for the held indexing call, then runs ahead of the indexing queued behind it", async () => {
  await using construction = new AsyncDisposableStack();
  const { root, connection, embed, record, recorded, release, width } = await scripted(construction);
  const held = embed(HOLD_MODEL, ["HOLD the first card"]);
  const heldSettled = Promise.allSettled([held]);
  let followersSettled: Promise<unknown> = Promise.resolve();
  try {
    await recorded("hold:start:HOLD the first card");
    const queued = embed(HOLD_MODEL, ["a queued card"]);
    const queried = root.app.runtime.executor.embed({
      connection: { ...connection, model: HOLD_MODEL },
      input: ["a lighthouse"],
      inputType: "query",
      signal: new AbortController().signal,
    });
    followersSettled = Promise.allSettled([queued, queried]);
    // Both calls reach the scheduler's queues before the held call is let go.
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
    expect((await record()).filter((line) => line.startsWith("hold:start:"))).toEqual(["hold:start:HOLD the first card"]);
    await release();
    const [, queuedResult, queryResult] = await Promise.all([held, queued, queried]);
    expect((await record()).filter((line) => line.startsWith("hold:start:"))).toEqual([
      "hold:start:HOLD the first card",
      "hold:start:a lighthouse",
      "hold:start:a queued card",
    ]);
    expect(asRows(queryResult.vectors)).toEqual([heldVector("a lighthouse", width)]);
    expect(asRows(queuedResult.vectors)).toEqual([heldVector("a queued card", width)]);
  } finally {
    // A failing case lets the held run finish and joins every call, so no call outlives the root as an unhandled rejection.
    await release();
    await Promise.all([heldSettled, followersSettled]);
  }
});

test("a new account's sign-up seed loads its encoder on both workers when a finished load left the weights on disk, and loads nothing otherwise", {
  timeout: 3 * QUERY_WORKER_BUDGET_MS,
}, async () => {
  await using construction = new AsyncDisposableStack();
  const { root, embed, record } = await scripted(construction, QUERY_WORKER_ON);
  const encoder = LOCAL_LIGHT_SEED_ROWS[0].model;
  const encoderLoads = async (): Promise<number> => loadsOf(await record(), "model", encoder);
  // The control: the owner's seed ran with nothing on disk, and its warm-up loaded nothing.
  await root.settleBackground();
  expect(await encoderLoads()).toBe(0);
  // A finished load leaves its record beside the model's files; a later boot would find the encoder's the same way.
  await embed("ok/model-w", ["text"]);
  const finished = join(root.modelCacheDir, "ok/model-w");
  const left = await readdir(finished);
  expect(left.length).toBeGreaterThan(0);
  await mkdir(join(root.modelCacheDir, encoder), { recursive: true });
  for (const file of left) {
    await copyFile(join(finished, file), join(root.modelCacheDir, encoder, file));
  }
  await root.actor();
  await root.settleBackground();
  // One load on the shared worker and one on the query worker, before any search asked.
  await expect.poll(encoderLoads, { timeout: QUERY_WORKER_BUDGET_MS }).toBe(2);
});
