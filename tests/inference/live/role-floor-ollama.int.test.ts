// @subject packages/inference/src/backends/openai-compat/ollama-native.ts
// @subject packages/inference/src/plan/role-floor.ts
// A merged same-role run against a real Ollama server, on both its chat routes: the native `/api/chat` takes one string
// per message, so the run arrives joined with the role-merge separator, and a top-k off arrives as `top_k: 0`; the
// OpenAI-compatible `/v1/chat/completions` takes the run as content parts. Tagged `live`, so only `E2E_LIVE=1` runs it.
// It skips naming what it looked for when no server answers at `ORB_LIVE_OLLAMA_URL` (default `http://127.0.0.1:11434`)
// or the server has not pulled the model. A small CPU model is enough: each turn asks for a few tokens.
import { joinRoleText, WARNING_CODE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ChatResult } from "@orb/inference";
import { isPlainObject } from "@orb/kit/guards";
import { expect, test } from "@orb/testkit/node";
import { transcriptConnection } from "@orb/testkit/node/helpers";
import { operatorKey, readMainEnv } from "@orb/tooling/floor/process/operator-keys";
import { conformanceRoot } from "../conformance/runtime.fixtures.ts";
import { wireConnection } from "../roles/runtime.fixtures.ts";
import { resolveHost } from "./live-key.fixtures.ts";
import type { SentRequest } from "./role-floor.fixtures.ts";
import { foldedRunTexts, recordingFetch, sharedRunHistory, wireMessages } from "./role-floor.fixtures.ts";

const URL_ENV = "ORB_LIVE_OLLAMA_URL";
const DEFAULT_URL = "http://127.0.0.1:11434";
const MODEL = "qwen2.5:0.5b";
const NATIVE_PATH = "/api/chat";
const COMPAT_PATH = "/v1/chat/completions";
const MAX_TOKENS = 16;
const LIVE_TIMEOUT_MS = 180_000;
const SERVER = (operatorKey(URL_ENV, readMainEnv()) ?? DEFAULT_URL).replace(/\/$/u, "");

/** Why the suite cannot run: no answer from the server, or the model is not pulled. Undefined when it can. */
async function unavailableReason(): Promise<string | undefined> {
  try {
    const listing: unknown = await (await fetch(`${SERVER}/api/tags`, { signal: AbortSignal.timeout(5000) })).json();
    const models = isPlainObject(listing) && Array.isArray(listing["models"]) ? listing["models"].filter(isPlainObject).map((entry) => entry["name"]) : [];
    return models.includes(MODEL) ? undefined : `${SERVER} has not pulled ${MODEL}`;
  } catch {
    return `no Ollama server answers at ${SERVER} (set ${URL_ENV})`;
  }
}

interface OllamaTurn {
  readonly turn: ChatResult;
  readonly sent: readonly SentRequest[];
}

async function runOnOllama(route: "native" | "compat", params: UserIntent): Promise<OllamaTurn> {
  const sent: SentRequest[] = [];
  await using root = await conformanceRoot({ providerFetch: recordingFetch(sent), networkExecution: { resolver: resolveHost } });
  // A loopback server is a private endpoint: the owner admits it, as the product asks them to.
  await root.services.settings.updateAppSettings({
    principal: await root.principalFor(root.ownerId),
    partial: { privateEndpointAllowlist: [new URL(SERVER).host] },
  });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: "ollama",
    model: MODEL,
    baseUrl: `${SERVER}/v1`,
    declaredFeatures: route === "native" ? {} : { nativeChat: "none" },
  });
  const turn = await root.app.runtime.executor.runChatTurn({
    connection: transcriptConnection(connection),
    signal: new AbortController().signal,
    params,
    systemPrompt: { static: "Answer in one short line.", dynamic: "" },
    history: sharedRunHistory(),
  });
  return { turn, sent };
}

function chatRequests(sent: readonly SentRequest[], path: string): readonly SentRequest[] {
  return sent.filter((request) => request.path === path);
}

test("Ollama's native chat route takes a merged run joined, and a top-k off as top_k 0", { tags: ["live"], timeout: LIVE_TIMEOUT_MS }, async ({ skip }) => {
  const reason = await unavailableReason();
  if (reason !== undefined) {
    return skip(reason);
  }
  const { turn, sent } = await runOnOllama("native", { maxOutputTokens: MAX_TOKENS, topK: 0 });
  expect(turn.reply.length).toBeGreaterThan(0);
  expect(chatRequests(sent, COMPAT_PATH)).toEqual([]);
  const [request] = chatRequests(sent, NATIVE_PATH);
  expect(request?.body["options"]).toMatchObject({ ["top_k"]: 0 });
  // One string per message: the run's rows join with the separator, each with its speaker written in.
  expect(wireMessages(request?.body ?? {}, "messages").filter(({ role }) => role !== "system")).toEqual([
    { role: "user", texts: [joinRoleText(foldedRunTexts())], asParts: false },
  ]);
  expect(turn.events.some((event) => event.kind === "warning" && event.code === WARNING_CODE.historyReshapedForRoleFloor)).toBe(true);
});

test("Ollama's OpenAI-compatible route takes a merged run as content parts", { tags: ["live"], timeout: LIVE_TIMEOUT_MS }, async ({ skip }) => {
  const reason = await unavailableReason();
  if (reason !== undefined) {
    return skip(reason);
  }
  const { turn, sent } = await runOnOllama("compat", { maxOutputTokens: MAX_TOKENS });
  expect(turn.reply.length).toBeGreaterThan(0);
  expect(chatRequests(sent, NATIVE_PATH)).toEqual([]);
  const [request] = chatRequests(sent, COMPAT_PATH);
  expect(wireMessages(request?.body ?? {}, "messages").filter(({ role }) => role !== "system")).toEqual([
    { role: "user", texts: foldedRunTexts(), asParts: true },
  ]);
});
