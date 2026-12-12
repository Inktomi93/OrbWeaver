// The local-light worker thread: runs the in-thread model cache and answers the host's calls
// (`worker-cache.ts`). Vector rows go back as transferred buffers, never as copies.

import process from "node:process";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import type { MessagePort, Transferable } from "node:worker_threads";
import { parentPort, workerData } from "node:worker_threads";
import type { InferenceLog, LocalLightModelCache, LocalLightWorkerOptions, LogFields } from "#src/contract/runtime.ts";
import { NO_PROVIDER_SECRETS, quotedText, scrubbedText } from "#src/contract/sanitize.ts";
import { toWorkerFailure } from "./worker-cache.ts";
import type { LocalLightHostMessage, LocalLightLogLevel, LocalLightWorkerCall, LocalLightWorkerMessage, LocalLightWorkerValue } from "./worker-contract.ts";

// While idle, the worker collects garbage this often: a finished model load keeps allocating for tens of seconds.
const IDLE_COLLECT_MS = 10_000;

async function run(cache: LocalLightModelCache, call: LocalLightWorkerCall): Promise<LocalLightWorkerValue> {
  switch (call.op) {
    case "embedTexts":
      return { op: call.op, value: await cache.embedTexts(call.modelId, call.texts, undefined, call.encoding) };
    case "embedClipTexts":
      return { op: call.op, value: await cache.embedClipTexts(call.modelId, call.texts, undefined, call.encoding) };
    case "embedImages":
      return { op: call.op, value: await cache.embedImages(call.modelId, call.images) };
    case "scorePairs":
      return { op: call.op, value: await cache.scorePairs(call.modelId, call.query, call.documents, call.serving) };
    case "preload":
      await cache.preload(call.slot, call.modelId, call.onnx);
      return { op: call.op, value: null };
    default: {
      const exhaustive: never = call;
      return exhaustive;
    }
  }
}

// A model load leaves the weight file behind as garbage ArrayBuffers, hundreds of MB for the encoder. An idle
// worker never allocates enough to trigger a GC, so it would hold them indefinitely.
// SECURITY: `--expose-gc` is a process-wide V8 flag. While it is set, every new context on any thread and every
// new Worker gains a `gc` global, so it is cleared again the moment this one context has captured `gc`.
function idleCollector(): () => void {
  setFlagsFromString("--expose-gc");
  const collect: unknown = runInNewContext("gc");
  setFlagsFromString("--no-expose-gc");
  if (typeof collect !== "function") {
    throw new Error("local-light worker: --expose-gc exposed no gc function");
  }
  return (): void => {
    Reflect.apply(collect, undefined, []);
  };
}

// Only whole-buffer rows are transferred: a view into a shared or pooled buffer would detach bytes it does not own.
function transfers(value: LocalLightWorkerValue["value"]): Transferable[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((row) =>
    row instanceof Float32Array && row.buffer instanceof ArrayBuffer && row.byteOffset === 0 && row.byteLength === row.buffer.byteLength ? [row.buffer] : [],
  );
}

async function main(port: MessagePort, options: LocalLightWorkerOptions): Promise<void> {
  const post = (message: LocalLightWorkerMessage, transferList: Transferable[] = []): void => {
    port.postMessage(message, transferList);
  };
  const logAt =
    (level: LocalLightLogLevel) =>
    (fields: LogFields, message: string): void => {
      post({ type: "log", level, fields: { ...fields }, message });
    };
  const log: InferenceLog = { debug: logAt("debug"), info: logAt("info"), warn: logAt("warn"), error: logAt("error") };
  const { createModelCache } = await import("./model-cache.ts");
  const cache = createModelCache({
    ...options,
    log,
    detach: (name, fn) => {
      fn().catch((err: unknown) => {
        log.warn(
          { name: quotedText(name, NO_PROVIDER_SECRETS), err: scrubbedText(String(err), NO_PROVIDER_SECRETS) },
          "local-light: a detached model task failed",
        );
      });
    },
  });
  const collect = idleCollector();
  let inFlight = 0;
  let idleTimer: ReturnType<typeof setInterval> | undefined;
  const settle = (): void => {
    inFlight -= 1;
    if (inFlight === 0) {
      idleTimer = setInterval(collect, IDLE_COLLECT_MS);
    }
  };
  port.on("message", (posted: unknown) => {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- law 1: a host message is structured-cloned across the thread boundary from this worker's own spawner (UNSAFE_CAST_HOMES)
    const message = posted as LocalLightHostMessage;
    clearInterval(idleTimer);
    // A message is only read between native calls, never inside one, so exiting here is always safe.
    if (message.type === "close") {
      process.exit(0);
    }
    const { id, call } = message;
    inFlight += 1;
    run(cache, call)
      .then(
        (result) => {
          post({ type: "reply", id, loadFailed: cache.loadFailed(call.modelId), ...result }, transfers(result.value));
        },
        (err: unknown) => {
          post({ type: "failure", id, loadFailed: cache.loadFailed(call.modelId), failure: toWorkerFailure(err) });
        },
      )
      .finally(settle);
  });
}

if (parentPort !== null) {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- law 1: `workerData` arrives untyped from this worker's own spawner (UNSAFE_CAST_HOMES)
  await main(parentPort, workerData as LocalLightWorkerOptions);
}
