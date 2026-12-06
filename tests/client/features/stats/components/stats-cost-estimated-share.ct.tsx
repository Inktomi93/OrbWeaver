// @subject packages/client/src/features/stats/lib/analytics-view-model.ts
// @subject packages/client/src/features/stats/surfaces/analytics-overview-surface.tsx
// @subject packages/client/src/features/stats/components/analytics-models-tab.tsx
// A stats cost total marks the share of it a route's price estimated: the all-time figure and each model row. Both
// replies come from real turns; only the provider bytes are scripted. A direct Anthropic reply reports no cost, so the
// catalog prices it; an OpenRouter reply reports its own cost.

import { builtinProvider, modelIdSchema } from "@orb/contracts/inference";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { formatUsd } from "@orb/kit/strings";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { makePromptConfig, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import type { ChatRoot } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  createChatRoot,
  createCorpusProviderExecution,
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import { anthropicTextReply } from "@orb/testkit/node/helpers";
import type { Locator, Page, PlaywrightTestArgs } from "@playwright/test";
import { ANALYTICS_COST_LABEL_LEAD } from "#client/features/stats/lib/analytics-names.ts";
import { ESTIMATE_MARK } from "#client/lib/estimate-mark.ts";
import type { AccountingCoverageStory } from "./_accounting-coverage-stories.tsx";

const STORY = "tests/client/features/stats/components/_accounting-coverage-stories/AccountingCoverageStory";
// A curated Anthropic price exists for this model and the direct wire reports no cost, so its replies are priced estimates.
const ESTIMATED_MODEL = modelIdSchema.parse("claude-opus-5");
const MEASURED_MODEL = modelIdSchema.parse("openai/gpt-4.1-mini");
const MEASURED_COST_USD = 0.25;
// Distinct counts, so a row's input line cannot read its output count unnoticed.
const MEASURED_PROMPT_TOKENS = 12;
const MEASURED_COMPLETION_TOKENS = 3;
const PROCEDURES = [
  "sessions.me",
  "settings.getUserSettings",
  "stats.freshness",
  "stats.wrapped",
  "stats.timeseries",
  "stats.overview",
  "stats.momentum",
  "stats.byModel",
  "stats.embeddingCalls",
  "stats.latency",
] as const;
const REPLY_KINDS = ["estimated", "measured"] as const;
type ReplyKind = (typeof REPLY_KINDS)[number];

function endpointOf(provider: "anthropic" | "openrouter"): string {
  const base = builtinProvider(provider)?.baseUrl;
  if (base === undefined) {
    throw new Error(`${provider} has no hosted endpoint`);
  }
  return base;
}

function openRouterCostedReply(): Response {
  const usage = {
    ["prompt_tokens"]: MEASURED_PROMPT_TOKENS,
    ["completion_tokens"]: MEASURED_COMPLETION_TOKENS,
    ["total_tokens"]: MEASURED_PROMPT_TOKENS + MEASURED_COMPLETION_TOKENS,
    cost: MEASURED_COST_USD,
  };
  const frame = { id: "gen-costed", model: MEASURED_MODEL, choices: [{ index: 0, delta: { content: "The tide turns." }, ["finish_reason"]: "stop" }], usage };
  return new Response(`data: ${JSON.stringify(frame)}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
}

// One real turn per listed reply, each on the connection whose wire prices it that way.
async function costRoom(replies: readonly ReplyKind[]): Promise<ChatRoot> {
  const openRouter = `${endpointOf("openrouter").replace(/\/$/u, "")}/chat/completions`;
  const provider = createCorpusProviderExecution({
    baseUrl: endpointOf("anthropic"),
    modelIds: [ESTIMATED_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "unused",
    images: [],
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    anthropicMessages: () => anthropicTextReply(ESTIMATED_MODEL, "The lamp is lit."),
  });
  await using construction = new AsyncDisposableStack();
  const h = construction.use(
    await createChatRoot({
      promptConfig: makePromptConfig({ params: { effort: "low" } }),
      memoryEnabled: false,
      server: { secretBoxKey: SECRET_BOX_TEST_KEY, networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) } },
      providerFetch: (input, init) => {
        const request = new Request(input, init);
        return request.url === openRouter ? Promise.resolve(openRouterCostedReply()) : provider.execute(request);
      },
    }),
  );
  const connectionOf = async (kind: ReplyKind): Promise<Parameters<ChatRoot["caller"]["connection"]["setBinding"]>[0]["connectionId"]> => {
    const providerId = kind === "estimated" ? "anthropic" : "openrouter";
    const credential = await h.root.services.credentials.add({ principal: h.owner, provider: providerId, key: `controlled-${kind}-key` });
    const model = kind === "estimated" ? ESTIMATED_MODEL : MEASURED_MODEL;
    return (await h.root.services.connection.create({ principal: h.owner, providerId, credentialId: credential.id, baseUrl: null, model })).id;
  };
  for (const kind of replies) {
    await h.caller.connection.setBinding({ task: "chat", connectionId: await connectionOf(kind) });
    const reply = (await h.root.services.chat.generate({ principal: h.owner, chatId: h.chatId })).messages.at(-1);
    if (reply?.costProvenance !== kind) {
      throw new Error(`the ${kind} turn recorded ${reply?.costProvenance ?? "no reply"}`);
    }
  }
  construction.move();
  return h;
}

async function mountInsights(page: Page, h: ChatRoot, mount: PlaywrightTestArgs["mount"]): Promise<void> {
  await routeTrpc(page, serveCorpusProcedures(h.caller, PROCEDURES));
  await mount<typeof AccountingCoverageStory>(STORY, {
    appearance: appearanceSettingsSchema.parse({}),
    characterId: null,
    view: "paired",
    width: 520,
    height: 1400,
  });
}

function costFigure(page: Page): Locator {
  return page
    .locator('[data-slot="accounting-content-subject"] [data-slot="stat-figure"]')
    .filter({ has: page.locator('[data-slot="stat-figure-label"]', { hasText: new RegExp(`^${ANALYTICS_COST_LABEL_LEAD}`, "u") }) });
}

function modelRow(page: Page, model: string): Locator {
  return page.locator('[data-slot="accounting-models-subject"]').getByRole("listitem").filter({ hasText: model });
}

test("a total holding an estimated reply marks the total and states the estimated share, and the model row it came from", async ({ mount, page }) => {
  await using h = await costRoom(REPLY_KINDS);
  const wrapped = await h.caller.stats.wrapped();
  if (wrapped === null || wrapped.costUsd === null || wrapped.estimatedCostUsd === null) {
    throw new Error("the mixed turns recorded no cost");
  }
  // The measured reply's reported cost is the only part of the total that is not estimated.
  expect(wrapped.costUsd - wrapped.estimatedCostUsd).toBeCloseTo(MEASURED_COST_USD, 12);
  expect(wrapped.estimatedCostUsd).toBeGreaterThan(0);

  await mountInsights(page, h, mount);
  const figure = costFigure(page);
  await expect(figure.locator('[data-slot="stat-figure-value"]')).toHaveText(`${ESTIMATE_MARK}${formatUsd(wrapped.costUsd)}`);
  await expect(figure.locator('[data-slot="stat-figure-label"]')).toContainText(`${ESTIMATE_MARK}${formatUsd(wrapped.estimatedCostUsd)}`);
  await expect(modelRow(page, "claude-opus-5")).toContainText(`${ESTIMATE_MARK}$`);
  // The control: the measured model's row on the same screen carries no estimate mark.
  await expect(modelRow(page, "gpt-4.1-mini")).toContainText(formatUsd(MEASURED_COST_USD));
  await expect(modelRow(page, "gpt-4.1-mini")).not.toContainText(`${ESTIMATE_MARK}$`);
});

test("a fully measured total carries no estimate mark and states no estimated share", async ({ mount, page }) => {
  await using h = await costRoom(["measured"]);
  const wrapped = await h.caller.stats.wrapped();
  expect(wrapped).toMatchObject({ costUsd: MEASURED_COST_USD, estimatedCostUsd: 0 });

  await mountInsights(page, h, mount);
  const figure = costFigure(page);
  await expect(figure.locator('[data-slot="stat-figure-value"]')).toHaveText(formatUsd(MEASURED_COST_USD));
  await expect(figure.locator('[data-slot="stat-figure-label"]')).not.toContainText("$");
  await expect(modelRow(page, "gpt-4.1-mini")).not.toContainText(`${ESTIMATE_MARK}$`);
});

test("a model row's input line reads the model's input tokens, beside the output count its figure shows", async ({ mount, page }) => {
  await using h = await costRoom(["measured"]);
  await mountInsights(page, h, mount);
  const row = modelRow(page, "gpt-4.1-mini");
  await expect(row).toContainText(new RegExp(`Input ${MEASURED_PROMPT_TOKENS}\\b`, "u"));
  // The control: the output count is on the row too, so the input line is not reading it.
  await expect(row).toContainText(new RegExp(`${MEASURED_COMPLETION_TOKENS} tok ·`, "u"));
  await expect(row).not.toContainText(new RegExp(`Input ${MEASURED_COMPLETION_TOKENS}\\b`, "u"));
});
