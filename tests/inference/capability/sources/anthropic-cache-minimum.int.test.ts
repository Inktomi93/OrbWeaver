// @subject packages/inference/src/capability/sources/curated/anthropic.ts
// A Claude id's prompt-cache minimum is its own published figure, on the direct route and through OpenRouter alike, so
// a prefix between the figure and the family default is cached where it can be, never skipped.
// Model ids: each case names the matrix row it reads, so earlier-generation and shut-down ids stay beside the current ones; moving a case to the newest id would read a different row.
import type { Capability } from "@orb/contracts/inference";
import { OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

const OFFLINE = { providerFetch: (): Promise<Response> => Promise.reject(new Error("the capability read must not reach the network")) };

function cacheMinimum(capability: Capability): number | undefined {
  if (capability.kind !== "generation") {
    throw new Error(`the connection resolved as ${capability.kind}`);
  }
  return present(capability.generation.turns).cacheMinTokens;
}

test("Haiku 5.5 caches from 512 tokens and the 4.x ids from their own figures, not the 4096 family default", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const minimumOf = async (providerId: string, model: string): Promise<number | undefined> =>
    cacheMinimum((await wireConnection(root, { task: "chat", providerId, model })).capability);

  expect(await minimumOf("anthropic", "claude-haiku-5-5")).toBe(512);
  expect(await minimumOf(OPENROUTER_PROVIDER_ID, "anthropic/claude-haiku-5.5")).toBe(512);
  expect(await minimumOf("anthropic", "claude-sonnet-4-20250514")).toBe(1024);
  expect(await minimumOf(OPENROUTER_PROVIDER_ID, "anthropic/claude-opus-4.1")).toBe(1024);
  expect(await minimumOf("anthropic", "claude-opus-4-20250514")).toBe(1024);
  // The controls: Haiku 4.5 keeps its 4096, and Sonnet 4.5 is not read as Sonnet 4.
  expect(await minimumOf("anthropic", "claude-haiku-4-5")).toBe(4096);
  expect(await minimumOf("anthropic", "claude-sonnet-4-5")).toBe(1024);
  expect(await minimumOf("anthropic", "claude-opus-4-5")).toBe(4096);
});
