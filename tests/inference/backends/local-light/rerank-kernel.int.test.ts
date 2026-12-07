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
import { expect, test } from "@orb/testkit/node";
import { ownedTempDir } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, runtimeConnection } from "../../roles/runtime.fixtures.ts";

// The earlier default reranker: a sequence-classification head, served over a 512-token window.
const MINILM = modelIdSchema.parse("Xenova/ms-marco-MiniLM-L-6-v2");
const WINDOW = 512;
// A pair adds `[CLS]`, `[SEP]` and `[SEP]` to its two texts.
const SPECIALS = 3;

function kernelSource(recordPath: string): string {
  return `import { appendFileSync } from "node:fs";
const RECORD = ${JSON.stringify(recordPath)};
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
): Promise<{ readonly scores: readonly (number | undefined)[]; readonly record: readonly string[] }> {
  await using construction = new AsyncDisposableStack();
  const directory = await ownedTempDir(construction, "orb-rerank-kernel-");
  const recordPath = join(directory, "record.log");
  const kernelPath = join(directory, "kernel.mjs");
  await mkdir(directory, { recursive: true });
  await writeFile(recordPath, "");
  await writeFile(kernelPath, kernelSource(recordPath));
  const root = construction.use(await createRuntimeRoot({ logLevel: "error", modelKernelModule: pathToFileURL(kernelPath).href }));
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
  const { scores, record } = await reranked(["d".repeat(900)], "q".repeat(600));
  // Budget 512 - 3 = 509: the query keeps floor(509 / 2) = 254, the document keeps 509 - 254 = 255.
  expect(pairsOf(record)).toEqual(["tokenizer:pair:254:255"]);
  expect(scores).toEqual([WINDOW]);
  // The control: a pair inside the window reaches the tokenizer whole.
  const inside = await reranked(["d".repeat(20)], "q".repeat(10));
  expect(pairsOf(inside.record)).toEqual(["tokenizer:pair:10:20"]);
});
