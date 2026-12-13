// @subject packages/inference/src/backends/local-light/model-cache.ts
// A local reranker runs in the worker thread, so the kernel harness reaches it: the real worker, cache and task layer run
// over a scripted transformers library whose tokenizer counts one token per character (plus the three a pair adds) and
// whose sequence-classification model answers two logits per row, `-length` then `length`. Each case reads what the
// caller sees (the score of each document, in the caller's order) or what the library was asked (the pairs it was
// handed, the forward passes it ran).
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { modelIdSchema } from "@orb/contracts/inference";
import type { LocalLightModelCache } from "@orb/inference";
import { ownText, ProviderError } from "@orb/inference";
import { brandedId } from "@orb/kit/ids";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { ownedTempDir } from "@orb/testkit/node/helpers";
import { RERANK_CLAMPED_EVENT } from "#inference/contract/provider-events.ts";
import { createRuntimeRoot, runtimeConnection } from "../../roles/runtime.fixtures.ts";

// The earlier default reranker: a sequence-classification head, served over a 512-token window.
const MINILM = modelIdSchema.parse("Xenova/ms-marco-MiniLM-L-6-v2");
const WINDOW = 512;
const LOG_SCAN_LIMIT = 200;
// A pair adds `[CLS]`, `[SEP]` and `[SEP]` to its two texts.
const SPECIALS = 3;

/** How the scripted classifier misbehaves: it answers one row fewer or one row more than it was handed, or it raises a
 *  refusal inside the worker thread carrying every field the worker boundary must keep. */
const QUIRKS = ["none", "short-pass", "long-pass", "worker-refusal"] as const;
type Quirk = (typeof QUIRKS)[number];

// The worker thread loads the same package door the host does, so a `ProviderError` the kernel raises there is the product's class.
const INFERENCE_MODULE = import.meta.resolve("@orb/inference");

// A field the worker boundary carries is one `ProviderError.carried()` lists, so the record below is total by type: a new
// carried field fails `tsc` here until the case sends it.
type CarriedFields = Omit<ReturnType<ProviderError["carried"]>, "kind" | "retryable">;

// Every field the refusal raised in the worker carries, besides its kind, retryability and message.
const WORKER_REFUSAL_FIELDS = {
  resetsAt: 1_750_000_000_000,
  apiErrorStatus: 429,
  model: modelIdSchema.parse("scripted/worker-model"),
  terminalReason: "rapid_refill_breaker",
  detail: ownText`scripted_detail`,
  sessionId: brandedId("AgentSdkSessionId").parse("a95fcd1f-a1ca-42db-ac6c-de6b1f01091d"),
  requestId: ownText`req_worker_1`,
  width: { stated: 1024, measured: 768 },
  violations: [{ kind: "vendor-refused", mode: "hosted-common", rule: "oneOf" }],
  imageRefusals: [{ cause: "ratio-unlisted", message: ownText`the scripted model takes no 7:3 aspect ratio` }],
  partialItems: [{ text: "one finished item", usage: { tokensIn: 3, tokensOut: 2, costUsd: null, costProvenance: "measured" } }],
  uncomposable: { pinned: "chat-completions", auto: "responses", conflicts: ["reasoning-forbids-tools"] },
  serverFact: { kind: "sampler", knob: "topK" },
} satisfies CarriedFields;

function kernelSource(recordPath: string, quirk: Quirk): string {
  return `import { appendFileSync } from "node:fs";
const RECORD = ${JSON.stringify(recordPath)};
const QUIRK = ${JSON.stringify(quirk)};
const note = (line) => appendFileSync(RECORD, line + "\\n");
export const loadTransformers = async (nativeLoad) => {
  const library = await nativeLoad();
  const { Tensor } = library;
  const SPECIALS = ${String(SPECIALS)};
  class ScriptedTokenizer {
    static async from_pretrained(id) {
      note("tokenizer:load:" + id);
      const tokenize = (queries, options) => {
        const lengths = queries.map((query, row) => Math.min(query.length + options.text_pair[row].length + SPECIALS, options.max_length));
        queries.forEach((query, row) => note("tokenizer:pair:" + query.length + ":" + options.text_pair[row].length));
        const width = Math.max(...lengths);
        const mask = new BigInt64Array(queries.length * width);
        lengths.forEach((length, row) => mask.fill(1n, row * width, row * width + length));
        return {
          input_ids: new Tensor("int64", new BigInt64Array(queries.length * width), [queries.length, width]),
          attention_mask: new Tensor("int64", mask, [queries.length, width]),
        };
      };
      tokenize.encode = (text, options = {}) => {
        const ids = Array.from(text, (character) => character.codePointAt(0));
        return options.text_pair === undefined || options.text_pair === null
          ? ids
          : [1, ...ids, 2, ...Array.from(options.text_pair, (character) => character.codePointAt(0)), 2];
      };
      tokenize.decode = (ids) => String.fromCodePoint(...ids);
      return tokenize;
    }
  }
  class ScriptedClassifier {
    static async from_pretrained(id) {
      note("model:load:" + id);
      const model = async (inputs) => {
        const [rows, width] = inputs.input_ids.dims;
        note("model:run:" + rows + "x" + width);
        const logits = new Float32Array(rows * 2);
        for (let row = 0; row < rows; row += 1) {
          let length = 0;
          for (let at = 0; at < width; at += 1) {
            length += Number(inputs.attention_mask.data[row * width + at]);
          }
          logits[row * 2] = -length;
          logits[row * 2 + 1] = length;
        }
        if (QUIRK === "short-pass") {
          return { logits: new Tensor("float32", logits.slice(0, (rows - 1) * 2), [rows - 1, 2]) };
        }
        if (QUIRK === "long-pass") {
          const wide = new Float32Array((rows + 1) * 2);
          wide.set(logits);
          return { logits: new Tensor("float32", wide, [rows + 1, 2]) };
        }
        if (QUIRK === "worker-refusal") {
          const { ProviderError } = await import(${JSON.stringify(INFERENCE_MODULE)});
          throw new ProviderError({ kind: "invalid", retryable: false, message: "the scripted worker refused", ...${JSON.stringify(WORKER_REFUSAL_FIELDS)} });
        }
        return { logits: new Tensor("float32", logits, [rows, 2]) };
      };
      model.config = {};
      model.dispose = async () => note("model:dispose:" + id);
      return model;
    }
  }
  return { ...library, AutoTokenizer: ScriptedTokenizer, AutoModelForSequenceClassification: ScriptedClassifier };
};
export const fetch = () => Promise.reject(new Error("the scripted kernel never fetches"));
`;
}

/** The documents the cross-encoder scored, in the caller's order, and the library's record of the turn. */
async function reranked(
  documents: readonly string[],
  query: string,
  quirk: Quirk = "none",
): Promise<{ readonly scores: readonly (number | undefined)[]; readonly record: readonly string[]; readonly log: readonly string[] }> {
  await using construction = new AsyncDisposableStack();
  const directory = await ownedTempDir(construction, "orb-rerank-kernel-");
  const recordPath = join(directory, "record.log");
  const kernelPath = join(directory, "kernel.mjs");
  await mkdir(directory, { recursive: true });
  await writeFile(recordPath, "");
  await writeFile(kernelPath, kernelSource(recordPath, quirk));
  const root = construction.use(await createRuntimeRoot({ logLevel: "warn", modelKernelModule: pathToFileURL(kernelPath).href }));
  const connection = await runtimeConnection(root, "rerank", { providerId: "local-light", model: MINILM, baseUrl: null, allowBackground: true });
  const result = await root.app.runtime.executor.rerank({
    signal: new AbortController().signal,
    connection,
    query,
    documents: documents.map((text, index) => ({ id: `doc-${String(index)}`, text })),
  });
  const byId = new Map(result.hits.map((hit) => [hit.id, hit.score]));
  return {
    scores: documents.map((_, index) => byId.get(`doc-${String(index)}`)),
    record: (await readFile(recordPath, "utf8")).split("\n").filter((line) => line.length > 0),
    log: root.observability.logLines(LOG_SCAN_LIMIT),
  };
}

const runsOf = (record: readonly string[]): string[] => record.filter((line) => line.startsWith("model:run:"));
const pairsOf = (record: readonly string[]): string[] => record.filter((line) => line.startsWith("tokenizer:pair:"));

test("a rerank groups pairs by length under the token budget, and each document takes the score of its own pair in the caller's order", async () => {
  const query = "qqqq";
  // Pair lengths 404, 400, 406, 402, 405, 401, 403: a pass of five fits 2048 cells at 404, a sixth at 405 does not.
  const lengths = [404, 400, 406, 402, 405, 401, 403];
  const documents = lengths.map((length) => "d".repeat(length - query.length - SPECIALS));
  const { scores, record } = await reranked(documents, query);
  // The classification head's answer is its last logit, `length`; its first logit, `-length`, is not the score.
  expect(scores).toEqual(lengths);
  // Shortest first: the five shortest pairs pad to 404, the two longest to 406.
  expect(runsOf(record)).toEqual(["model:run:5x404", "model:run:2x406"]);
});

test("a pair past the window is cut to it in the model's own tokens: the query to half the budget, the document to the rest", async () => {
  const { scores, record, log } = await reranked(["d".repeat(900)], "q".repeat(600));
  // Budget 512 - 3 = 509: the query keeps floor(509 / 2) = 254, the document keeps 509 - 254 = 255.
  expect(pairsOf(record)).toEqual(["tokenizer:pair:254:255"]);
  expect(scores).toEqual([WINDOW]);
  // Each cut side is logged, as the hosted rerank logs its cut.
  expect(log.filter((line) => line.includes(RERANK_CLAMPED_EVENT))).toHaveLength(2);
  // The control: a pair inside the window reaches the tokenizer whole and logs no cut.
  const inside = await reranked(["d".repeat(20)], "q".repeat(10));
  expect(pairsOf(inside.record)).toEqual(["tokenizer:pair:10:20"]);
  expect(nonEmpty(inside.log).filter((line) => line.includes(RERANK_CLAMPED_EVENT))).toEqual([]);
});

async function refusalOf(attempt: Promise<unknown>): Promise<unknown> {
  return await attempt.then(
    () => undefined,
    (failure: unknown) => failure,
  );
}

test("a forward pass that scores fewer rows than it was handed is refused, not ranked with a zero", async () => {
  const documents = ["d".repeat(20), "d".repeat(30), "d".repeat(40)];
  // The control: the same documents through a faithful pass are all scored.
  expect((await reranked(documents, "qqqq")).scores).toHaveLength(documents.length);

  const failure = await refusalOf(reranked(documents, "qqqq", "short-pass"));

  expect(failure).toBeInstanceOf(ProviderError);
  expect(failure).toMatchObject({ kind: "server", retryable: false, message: expect.stringContaining("scored 2 of 3 pairs") });
});

test("a forward pass that scores more rows than it was handed is refused, not ranked by its first rows", async () => {
  const documents = ["d".repeat(20), "d".repeat(30), "d".repeat(40)];

  const failure = await refusalOf(reranked(documents, "qqqq", "long-pass"));

  expect(failure).toBeInstanceOf(ProviderError);
  expect(failure).toMatchObject({ kind: "server", retryable: false, message: expect.stringContaining("scored 4 of 3 pairs") });
});

test("a refusal raised inside the worker keeps every field it carried when it reaches the caller", async () => {
  const failure = await refusalOf(reranked(["d".repeat(20)], "qqqq", "worker-refusal"));

  expect(failure).toBeInstanceOf(ProviderError);
  expect(failure).toMatchObject({ message: expect.stringContaining("the scripted worker refused") });
  // The whole carried record, so a field the boundary drops is named by the diff.
  expect(failure instanceof ProviderError ? failure.carried() : null).toEqual({ kind: "invalid", retryable: false, ...WORKER_REFUSAL_FIELDS });
});

test("a cache that returns fewer scores than documents is refused by the rerank task", async () => {
  const localLightCache: LocalLightModelCache = {
    embedTexts: () => Promise.resolve([]),
    embedClipTexts: () => Promise.resolve([]),
    embedImages: () => Promise.resolve([]),
    scorePairs: (_modelId, _query, documents) => Promise.resolve(documents.slice(1).map((document) => document.length)),
    preload: () => Promise.resolve(),
    loadFailed: () => false,
  };
  await using root = await createRuntimeRoot({ logLevel: "error", localLightCache });
  const connection = await runtimeConnection(root, "rerank", { providerId: "local-light", model: MINILM, baseUrl: null, allowBackground: true });

  const failure = await refusalOf(
    root.app.runtime.executor.rerank({
      signal: new AbortController().signal,
      connection,
      query: "qqqq",
      documents: ["one", "two", "three"].map((text, index) => ({ id: `doc-${String(index)}`, text })),
    }),
  );

  expect(failure).toBeInstanceOf(ProviderError);
  expect(failure).toMatchObject({ kind: "invalid", message: expect.stringContaining("returned 2 scores for 3 documents") });
});
