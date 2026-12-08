// @subject packages/inference/src/plan/role-floor.ts
// The role-floor step against the hosted services: two players' adjacent user rows and a preset's note one row above the
// end reach the wire as one user message with a part per row, each with its speaker, and the vendor accepts the body.
// Tagged `live`, so only `E2E_LIVE=1` runs it. Each case skips naming the key it looked for when none is set, and skips
// as "key unusable" when the service refuses the key. Each turn spends a few tokens, except the Claude cache turn,
// whose prefix is long enough to be cached.
import { OPENROUTER_PROVIDER_ID, SHIPPED_PROMPT_CACHE, WARNING_CODE } from "@orb/contracts/inference";
import type { ChatResult } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { transcriptConnection } from "@orb/testkit/node/helpers";
import { conformanceRoot } from "../conformance/runtime.fixtures.ts";
import { wireConnection } from "../roles/runtime.fixtures.ts";
import { keyFromNames, keyNamesOf, keyUnusableReason, noKeyReason, resolveHost } from "./live-key.fixtures.ts";
import type { SentRequest } from "./role-floor.fixtures.ts";
import { foldedRunTexts, recordingFetch, sharedRunHistory, wireMessages } from "./role-floor.fixtures.ts";

const LIVE_TIMEOUT_MS = 120_000;
const MAX_TOKENS = 32;
// Haiku 4.5's curated row states a strict floor: it takes no system row anywhere and no two adjacent rows of one role.
const STRICT_CLAUDE = "claude-haiku-4-5";
// Long enough to pass Haiku's cache minimum.
const CACHED_PREFIX = Array.from({ length: 600 }, (_, line) => `Rule ${line}: the lighthouse keeper logs every passing ship by name and hour.`).join("\n");

function reshaped(turn: ChatResult): boolean {
  return turn.events.some((event) => event.kind === "warning" && event.code === WARNING_CODE.historyReshapedForRoleFloor);
}

test("a strict Claude takes two players' rows and a preset note as one user message of parts, and a second turn reads the cache", {
  tags: ["live"],
  timeout: LIVE_TIMEOUT_MS,
}, async ({ skip }) => {
  const names = keyNamesOf("anthropic", true);
  const key = keyFromNames(names);
  if (key === null) {
    return skip(noKeyReason("Anthropic", names));
  }
  const sent: SentRequest[] = [];
  await using root = await conformanceRoot({ providerFetch: recordingFetch(sent), networkExecution: { resolver: resolveHost } });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: "anthropic",
    model: STRICT_CLAUDE,
    key,
    promptCache: { ...SHIPPED_PROMPT_CACHE, enabled: true },
  });
  const turn = async (): Promise<ChatResult> =>
    await root.app.runtime.executor.runChatTurn({
      connection: transcriptConnection(connection),
      signal: new AbortController().signal,
      params: { maxOutputTokens: MAX_TOKENS },
      systemPrompt: { static: CACHED_PREFIX, dynamic: "" },
      history: sharedRunHistory(),
    });
  let first: ChatResult;
  let second: ChatResult;
  try {
    first = await turn();
    second = await turn();
  } catch (error) {
    const reason = keyUnusableReason(error, "Anthropic");
    if (reason === undefined) {
      throw error;
    }
    return skip(reason);
  }
  expect(first.reply.length).toBeGreaterThan(0);
  expect(reshaped(first)).toBe(true);
  // Each turn went out as one user message, with a text block per row and each speaker written into its row.
  const [firstBody, secondBody] = sent.map(({ body }) => wireMessages(body, "messages"));
  for (const messages of [firstBody, secondBody]) {
    expect(messages).toEqual([{ role: "user", texts: foldedRunTexts(), asParts: true }]);
  }
  expect((first.usage.cacheWriteTokens ?? 0) + (first.usage.cacheReadTokens ?? 0)).toBeGreaterThan(0);
  expect(second.usage.cacheReadTokens).toBeGreaterThan(0);
});

const MERGE_KNOB = { advanced: { roleHandling: "merge" } } as const;

const PARTS_ROUTES = [
  // The cheapest current models the live lists carry (docs/law/model-matrix-google-gemini.md, Models in scope).
  { name: "OpenRouter's chat route", provider: OPENROUTER_PROVIDER_ID, model: "google/gemini-3.5-flash-lite", api: "chat-completions", key: "messages" },
  { name: "Gemini's native route", provider: "google", model: "gemini-3.5-flash-lite", api: "google-generative-ai", key: "contents" },
] as const;

test.for(PARTS_ROUTES)("$name accepts a merged same-role run as parts and answers", { tags: ["live"], timeout: LIVE_TIMEOUT_MS }, async (route, { skip }) => {
  const names = keyNamesOf(route.provider, true);
  const key = keyFromNames(names);
  if (key === null) {
    return skip(noKeyReason(route.name, names));
  }
  const sent: SentRequest[] = [];
  await using root = await conformanceRoot({ providerFetch: recordingFetch(sent), networkExecution: { resolver: resolveHost } });
  const connection = await wireConnection(root, { task: "chat", providerId: route.provider, model: route.model, key });
  let turn: ChatResult;
  try {
    turn = await root.app.runtime.executor.runChatTurn({
      connection: transcriptConnection(connection),
      signal: new AbortController().signal,
      // The merge knob asks every model for the merging level, so a model whose own floor takes adjacent rows still gets the run.
      params: { maxOutputTokens: MAX_TOKENS, ...MERGE_KNOB },
      systemPrompt: { static: "Answer in one short line.", dynamic: "" },
      history: sharedRunHistory(),
    });
  } catch (error) {
    const reason = keyUnusableReason(error, route.name);
    if (reason === undefined) {
      throw error;
    }
    return skip(reason);
  }
  expect(turn.reply.length).toBeGreaterThan(0);
  const chat = sent.filter(({ body }) => route.key in body);
  expect(chat.map(({ body }) => wireMessages(body, route.key).filter(({ role }) => role !== "system"))).toEqual([
    [{ role: "user", texts: foldedRunTexts(), asParts: true }],
  ]);
});
