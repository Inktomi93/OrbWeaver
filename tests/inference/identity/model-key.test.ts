// @subject packages/inference/src/identity/model-key.ts
// The model key is the one fold every fact lookup reads. Each fold rule has a named case, each spelling a fold must
// leave alone has one, and the distinct pairs are the valuable half: a free serving, a preview and a sized id that
// looks like a version must never share a key with the model beside them. The generated half is
// `model-key-properties.test.ts`.
// Model ids: the cases fold dated, dashed and router spellings of real ids, so the retired and earlier-generation ids are the inputs the fold reads.
import { expect, test } from "@orb/testkit/node";
import { findModel, findSiblingModel, modelKeyOf, sameModel } from "#inference/identity/model-key.ts";

const FOLDS = [
  { rule: "an ISO-dated snapshot reads its generation", id: "openai/gpt-4o-2024-08-06", key: "openai/gpt-4o" },
  { rule: "a compact-dated snapshot reads its generation", id: "claude-sonnet-4-20250514", key: "claude-sonnet-4" },
  { rule: "a Vertex `@`-dated snapshot reads its generation", id: "claude-opus-4-5@20251101", key: "claude-opus-4.5" },
  {
    rule: "a date before an OpenRouter variant goes and the variant stays",
    id: "anthropic/claude-sonnet-4-5-20250929:thinking",
    key: "anthropic/claude-sonnet-4.5:thinking",
  },
  { rule: "Ollama's untagged name is its `:latest` tag", id: "llama3:latest", key: "llama3" },
  { rule: "a registry port is not a tag", id: "registry:5000/llama3:latest", key: "registry:5000/llama3" },
  { rule: "a dashed version pair reads dotted", id: "claude-3-5-sonnet", key: "claude-3.5-sonnet" },
  { rule: "a `v`-prefixed dashed version reads dotted", id: "deepseek-v3-1", key: "deepseek-v3.1" },
  { rule: "a date behind a `:latest` tag goes too", id: "qwen3.5-plus-20260420:latest", key: "qwen3.5-plus" },
] as const;

const UNFOLDED = [
  { why: "a size after the major is not a minor version", id: "meta-llama/llama-3-8b" },
  { why: "a size after the major is not a minor version", id: "gemma-2-9b" },
  { why: "a context size after the major is not a minor version", id: "phi-3-4k" },
  { why: "a mixture size holds no dash to fold", id: "mistralai/mixtral-8x7b" },
  { why: "a four-digit tag is not a minor version or a date", id: "gpt-4-0613" },
  { why: "a month and day is not a calendar date", id: "gemini-2.5-flash-preview-05-20" },
  { why: "a two-digit major is not a version pair", id: "preview-11-20" },
  { why: "month thirteen is not a calendar date", id: "model-2025-13-01" },
  { why: "the case a server lists is kept", id: "Qwen/Qwen3-30B-A3B-Instruct-2507" },
  { why: "a free serving keeps its tag", id: "deepseek/deepseek-r1:free" },
  { why: "a tag that only starts with `latest` is its own tag", id: "llama3:latest-q4" },
] as const;

const DISTINCT_PAIRS = [
  { why: "a `:free` serving is not its paid model", left: "deepseek/deepseek-r1:free", right: "deepseek/deepseek-r1" },
  { why: "a `-free` serving is not its paid model", left: "glm-4.6-free", right: "glm-4.6" },
  { why: "a preview is not its GA id", left: "gemini-3-pro-preview", right: "gemini-3-pro" },
  { why: "a dated preview is not its GA id", left: "gemini-2.5-pro-preview-2025-06-05", right: "gemini-2.5-pro" },
  { why: "a size is not a minor version", left: "meta-llama/llama-3-8b", right: "meta-llama/llama-3.8b" },
  { why: "a size is not a minor version", left: "gemma-2-9b", right: "gemma-2.9b" },
  { why: "a context size is not a minor version", left: "phi-3-4k", right: "phi-3.4k" },
  { why: "two mixture sizes are two models", left: "mistralai/mixtral-8x7b", right: "mistralai/mixtral-8x22b" },
  { why: "a point release is not its generation", left: "claude-opus-4-5", right: "claude-opus-4" },
] as const;

test.each(FOLDS)("$rule", ({ id, key }) => {
  expect(modelKeyOf(id)).toBe(key);
  expect(sameModel(id, key)).toBe(true);
});

test.each(UNFOLDED)("$id is its own key: $why", ({ id }) => {
  expect(modelKeyOf(id)).toBe(id);
});

test.each(DISTINCT_PAIRS)("$left and $right never share a key: $why", ({ left, right }) => {
  expect(modelKeyOf(left)).not.toBe(modelKeyOf(right));
  expect(sameModel(left, right)).toBe(false);
});

test("an alias reads as its target, folded like any other id", () => {
  expect(modelKeyOf("~anthropic/claude-sonnet-latest", "anthropic/claude-sonnet-5-5")).toBe("anthropic/claude-sonnet-5.5");
  // The control: with no target the alias is its own model.
  expect(modelKeyOf("~anthropic/claude-sonnet-latest")).toBe("~anthropic/claude-sonnet-latest");
});

test("a listed row is found by its exact spelling first, then by its key", () => {
  const rows = [{ id: "gpt-4o" }, { id: "gpt-4o-2024-08-06" }, { id: "llama3:latest" }];
  expect(findModel(rows, "gpt-4o-2024-08-06")).toBe(rows[1]);
  expect(findModel(rows, "gpt-4o-2024-11-20")).toBe(rows[0]);
  expect(findModel(rows, "llama3")).toBe(rows[2]);
  expect(findModel(rows, "gpt-4o-mini")).toBeUndefined();
});

test("another route's row is found across its namespace: the model's own spelling is exact, a fold of it is not", () => {
  const rows = [{ id: "zeta/zeta-9-chat" }, { id: "anthropic/claude-sonnet-5.5" }, { id: "zeta/zeta-9-chat:free" }];
  expect(findSiblingModel(rows, "zeta-9-chat")).toEqual({ row: rows[0], exact: true });
  // A hub organisation and a server's own case name the same model.
  expect(findSiblingModel(rows, "Zeta/Zeta-9-Chat")).toEqual({ row: rows[0], exact: true });
  // A dashed version and a dated snapshot reach the row only through the key, so the row speaks for a relative.
  expect(findSiblingModel(rows, "claude-sonnet-5-5")).toEqual({ row: rows[1], exact: false });
  expect(findSiblingModel(rows, "claude-sonnet-5.5-20261101")).toEqual({ row: rows[1], exact: false });
  // A free serving is another model, and an unlisted one has no row.
  expect(findSiblingModel(rows, "zeta-9-chat:free")).toEqual({ row: rows[2], exact: true });
  expect(findSiblingModel(rows, "zeta-9-chat-preview")).toBeUndefined();
});

test("two rows at the same rank state nothing for the model, and an exact row outranks a keyed one", () => {
  const twins = [{ id: "zeta/zeta-9-chat" }, { id: "other/zeta-9-chat" }];
  expect(findSiblingModel(twins, "zeta-9-chat")).toBeUndefined();
  const keyedTwins = [{ id: "zeta/zeta-9.1" }, { id: "zeta/zeta-9.1-20260101" }];
  expect(findSiblingModel(keyedTwins, "zeta-9-1")).toBeUndefined();
  // The control: the exact spelling picks one row out of the same pair.
  expect(findSiblingModel(keyedTwins, "zeta-9.1")).toEqual({ row: keyedTwins[0], exact: true });
});

test("a name with no key matches no row by key, even a row that has none either", () => {
  const rows = [{ id: "zeta/" }, { id: "zeta/zeta-9" }];
  expect(findSiblingModel(rows, "other/ ")).toBeUndefined();
  // The control: a keyed name beside the same rows finds its row by key.
  expect(findSiblingModel(rows, "zeta-9-20260101")).toEqual({ row: rows[1], exact: false });
});

test("a listed row with a blank id names no model and is passed over, never thrown on", () => {
  const rows = [{ id: "" }, { id: "   " }, { id: "llama3:latest" }];
  expect(findModel(rows, "llama3")).toBe(rows[2]);
  expect(findModel(rows, "gpt-4o")).toBeUndefined();
});
