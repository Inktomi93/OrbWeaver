// @subject packages/inference/src/catalog/anthropic.ts
// The built-in Anthropic row against the live service. Tagged `live`, so only `E2E_LIVE=1` runs it. It skips naming the
// key it looked for when none is set, and skips as "key unusable" when the service refuses the key, so a dead key never
// reads as a product failure. Each case spends a few tokens at most.
import { lookup } from "node:dns/promises";
import type { Capability, GenerationCapability } from "@orb/contracts/inference";
import { WARNING_CODE } from "@orb/contracts/inference";
import type { ChatResult } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { operatorKey, PROVIDER_KEY_NAMES_BY_PROVIDER, readMainEnv } from "@orb/tooling/floor/process/operator-keys";
import { conformanceRoot } from "../conformance/runtime.fixtures.ts";
import { wireConnection } from "../roles/runtime.fixtures.ts";

const PROVIDER = "anthropic";
// The probe key first: it is the operator's key for vendor checks, and the product key only stands in for it.
const KEY_NAMES = PROVIDER_KEY_NAMES_BY_PROVIDER.anthropic.toReversed();
const KEY = KEY_NAMES.map((name) => operatorKey(name, readMainEnv())).find((key) => key !== null) ?? null;
const NO_KEY_REASON = `no Anthropic key: ${KEY_NAMES.join(" and ")} are set in neither the environment nor the main checkout's env file`;
const LIVE_TIMEOUT_MS = 60_000;
const MAX_TOKENS = 32;

async function resolveHost(hostname: string): Promise<string[]> {
  return (await lookup(hostname, { all: true })).map((entry) => entry.address);
}

function liveRoot(): Promise<ServerTestHarness> {
  return conformanceRoot({ providerFetch: fetch, networkExecution: { resolver: resolveHost } });
}

function generation(capability: Capability): GenerationCapability {
  if (capability.kind !== "generation") {
    throw new Error(`the connection resolved as ${capability.kind}`);
  }
  return capability.generation;
}

test("the live model list states each model's window, output ceiling and thinking", { tags: ["live"], timeout: LIVE_TIMEOUT_MS }, async ({ skip }) => {
  if (KEY === null) {
    return skip(NO_KEY_REASON);
  }
  await using root = await liveRoot();
  const principal = await root.principalFor(root.ownerId);
  const listing = await root.services.connection.draftCatalogModels({ principal, providerId: PROVIDER, key: KEY, signal: new AbortController().signal });
  if (!listing.listed && listing.keyRefused === true) {
    return skip("Anthropic key unusable: the list read refused it");
  }
  expect(listing.listed ? listing.models.find((model) => model.id === "claude-haiku-5-5") : listing).toMatchObject({
    contextLength: 1_000_000,
    maxCompletionTokens: 128_000,
    inputModalities: ["text", "image"],
  });
  // A saved row reads the same list as its advertised facts.
  const credential = await root.services.credentials.add({ principal, provider: PROVIDER, key: KEY });
  const row = await root.services.connection.create({
    principal,
    providerId: PROVIDER,
    credentialId: credential.id,
    baseUrl: null,
    model: "claude-sonnet-5-5",
  });
  const view = await root.services.connection.capabilities({ reach: "full", principal, connectionId: row.id, signal: new AbortController().signal });
  expect(generation(view.capability).reasoning).toMatchObject({ mode: "adaptive", mandatory: false, offMode: "between-tools" });
});

test("a fast-mode extra drops on Haiku 5.5 and runs Opus 5.5 fast, at the fast rate", { tags: ["live"], timeout: LIVE_TIMEOUT_MS }, async ({ skip }) => {
  if (KEY === null) {
    return skip(NO_KEY_REASON);
  }
  await using root = await liveRoot();
  const turnOn = async (model: string): Promise<ChatResult> => {
    const connection = await wireConnection(root, { task: "chat", providerId: PROVIDER, model, key: KEY, extras: { speed: "fast" } });
    return await root.app.runtime.executor.runChatTurn({
      api: "anthropic-messages",
      connection,
      signal: new AbortController().signal,
      params: { maxOutputTokens: MAX_TOKENS, effort: "low" },
      systemPrompt: { static: "Answer in two words.", dynamic: "" },
      history: [{ role: "user", content: [{ type: "text", text: "Say hi." }] }],
    });
  };
  // Without the drop the service answers this turn with a 400.
  const haiku = await turnOn("claude-haiku-5-5");
  expect(haiku.events).toContainEqual(expect.objectContaining({ kind: "warning", code: WARNING_CODE.customParametersIgnored, key: "speed" }));
  // Opus 5.5 fast per MTok: 8 input, 40 output; a two-word turn caches nothing.
  const opus = await turnOn("claude-opus-5-5");
  const { tokensIn, tokensOut, costUsd } = opus.usage;
  expect(costUsd).toBeCloseTo(((tokensIn ?? 0) * 8 + (tokensOut ?? 0) * 40) / 1e6, 12);
});
