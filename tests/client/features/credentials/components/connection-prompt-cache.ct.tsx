import {
  factRowId,
  itemSwitchName,
  PROMPT_CACHE_AUTOMATIC_SETTING,
  PROMPT_CACHE_DISABLE_IMPLICIT_SETTING,
  PROMPT_CACHE_REQUEST_SETTING,
  PROMPT_CACHE_SYSTEM_SETTING,
} from "@orb/client/lib";
import type { ConnectionApi, DeclaredCapability, PromptCacheSettings, ProviderId } from "@orb/contracts/inference";
import {
  builtinProvider,
  effectivePromptCache,
  foldFeatures,
  NANOGPT_PROVIDER_ID,
  OPENAI_PROVIDER_ID,
  OPENROUTER_PROVIDER_ID,
  providerIdSchema,
  SUMMARIZE_CONCURRENCY_MAX,
} from "@orb/contracts/inference";
import { expectCacheProse } from "@orb/testkit/browser/spec";
import type { TrpcInput, TrpcRecorder } from "@orb/testkit/ct";
import { routeAuthConfig, routeTrpc, SETTINGS_VIEWER_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createServerHarness } from "@orb/testkit/node/composed";
import { capabilityReadOf } from "@orb/testkit/node/helpers";
import type { Locator, Page } from "@playwright/test";
import {
  CONNECTION_EDITOR_TIER_TITLES,
  ENDPOINT_QUIRKS_LABEL,
  FACT_RESET_VERB,
  factMaximumLabel,
  factOverrideName,
  factResetName,
  factSaveName,
  factYourValueName,
  PROMPT_CACHE_DEPTH_NAME,
  PROMPT_CACHE_IMPLICIT_GLOSS,
  PROMPT_CACHE_PREFIX_REQUEST_LEAD,
  PROMPT_CACHE_REPLAY_LEAD,
  PROMPT_CACHE_RETENTION_24H_LABEL,
  PROMPT_CACHE_RETENTION_IN_MEMORY_LABEL,
  PROMPT_CACHE_RETENTION_INHERIT_LABEL,
  promptCacheReplayState,
  promptCacheRetentionName,
} from "#client/features/credentials/lib/credentials-names.ts";
import { SUMMARIZE_CONCURRENCY_NAME } from "#client/lib/endpoint-feature-leaves.ts";
import type { ConnectionPromptCacheStory } from "./_prompt-cache-stories.tsx";

// The `X-OpenRouter-Cache` header values a connection can send.
const OPENROUTER_CACHE_HEADERS = ["true", "false"] as const;
type OpenRouterCacheHeader = (typeof OPENROUTER_CACHE_HEADERS)[number];

/** The tier's complete-response replay line for a replay decision. */
function replayLine(enabled: boolean, setByConnection: boolean): string {
  return `${PROMPT_CACHE_REPLAY_LEAD} ${promptCacheReplayState(enabled, setByConnection)}.`;
}

/** The connection label the cache tier names its switches after. */
const ROUTE_LABEL = "Caching route";

/** A real root holding the saved connection; it lives until the test disposes the capture. */
interface CacheCapture extends AsyncDisposable {
  readonly caller: object;
  readonly expectedUpdate: TrpcInput<"connection.update">;
  readonly authConfig: string;
  readonly physicalRequests: readonly string[];
}

const CACHE_READS = [
  ...SETTINGS_VIEWER_PROCEDURES,
  "settings.getUserSettings",
  "connection.list",
  "connection.listBindings",
  "credentials.list",
  "connection.providersAvailable",
  "connection.catalogModels",
  "connection.get",
  "connection.capabilities",
  "connection.resolveExplain",
  "connection.update",
  "connection.embedSpaceChangePreview",
] as const;

// Only vendor catalog bytes are scripted; the root owns saved connections, capability synthesis and cache policy.
async function captureCacheRoute(
  providerId: ProviderId,
  model: string,
  options: {
    readonly replay?: OpenRouterCacheHeader;
    readonly change?: Partial<PromptCacheSettings>;
    readonly declared?: DeclaredCapability;
    readonly api?: ConnectionApi;
  } = {},
): Promise<CacheCapture> {
  const { replay, change, declared, api } = options;
  const provider = builtinProvider(providerId);
  if (provider?.baseUrl === undefined) {
    throw new Error("The cache witness requires a canonical hosted provider");
  }
  const origin = new URL(provider.baseUrl).origin;
  const catalogPath = `${new URL(provider.baseUrl).pathname.replace(/\/$/u, "")}${providerId === "anthropic" ? "/v1" : ""}/models`;
  const physicalRequests: string[] = [];
  const catalogFetch: typeof fetch = (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (request.method !== "GET" || url.origin !== origin || url.pathname !== catalogPath) {
      throw new Error(`Unexpected cache witness physical request: ${request.method} ${url.origin}${url.pathname}`);
    }
    physicalRequests.push(request.url);
    if (providerId === "google") {
      return Promise.resolve(Response.json({ models: [{ name: `models/${model}`, supportedGenerationMethods: ["generateContent"] }] }));
    }
    if (providerId === OPENROUTER_PROVIDER_ID) {
      return Promise.resolve(
        Response.json({
          data: url.searchParams.has("output_modalities")
            ? []
            : [{ id: model, architecture: { ["input_modalities"]: ["text"], ["output_modalities"]: ["text"] }, ["supported_parameters"]: [] }],
        }),
      );
    }
    return Promise.resolve(Response.json({ data: [{ id: model }] }));
  };
  await using construction = new AsyncDisposableStack();
  const root = construction.use(
    await createServerHarness({
      secretBoxKey: Buffer.alloc(32, 17),
      startJobs: false,
      providerFetch: catalogFetch,
      networkExecution: {
        fetch: catalogFetch,
        resolver: (hostname) => {
          if (hostname !== new URL(origin).hostname) {
            throw new Error("Unexpected cache witness catalog hostname");
          }
          return Promise.resolve(["93.184.215.14"]);
        },
      },
    }),
  );
  const caller = await root.internalCallerFor(root.ownerId);
  const credential = await caller.credentials.add({ provider: providerId, key: "synthetic-cache-editor-key" });
  const connection = await caller.connection.create({
    providerId,
    credentialId: credential.id,
    label: ROUTE_LABEL,
    baseUrl: null,
    model,
    ...(replay === undefined ? {} : { transport: { headers: { "X-OpenRouter-Cache": replay } } }),
    ...(declared === undefined ? {} : { declared }),
    ...(api === undefined ? {} : { api }),
  });
  const connectionId = connection.id;
  const catalog = await caller.connection.catalogModels({ connectionId });
  if (!(catalog.listed && catalog.models.some((row) => row.id === model))) {
    throw new Error("The real provider catalog did not list the cache witness");
  }
  await caller.connection.update({ connectionId, patch: { modelCheck: "listed" } });
  const savedConnection = await caller.connection.get({ connectionId });
  const capability = capabilityReadOf(await caller.connection.capabilities({ reach: "full", connectionId }));
  const generation = capability.capability.kind === "generation" ? capability.capability.generation : null;
  if (generation === null) {
    throw new Error("The real saved cache witness did not resolve as generation");
  }
  const defaults = effectivePromptCache(savedConnection.promptCache, generation.turns?.promptCacheDefaultEnabled, generation.turns?.fixedCacheTtl);
  const expectedUpdate: TrpcInput<"connection.update"> = { connectionId, patch: { promptCache: { ...defaults, ...change } } };
  const authConfig = await root.http.request("/api/auth/config");
  if (!authConfig.ok) {
    throw new Error("The real cache witness root did not serve auth configuration");
  }
  const lifetime = construction.move();
  return { caller, expectedUpdate, authConfig: await authConfig.text(), physicalRequests, [Symbol.asyncDispose]: () => lifetime.disposeAsync() };
}

async function installCacheRoute(page: Page, captured: CacheCapture): Promise<TrpcRecorder> {
  await routeAuthConfig(page, captured.authConfig);
  return await routeTrpc(page, serveCorpusProcedures(captured.caller, CACHE_READS));
}

async function openCacheTier(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: /^Caching route · /u }).click();
  await page.getByRole("button", { name: new RegExp(`^${RegExp.escape(CONNECTION_EDITOR_TIER_TITLES.promptCache)}`, "u") }).click();
  const tier = page.locator('[data-slot="connection-prompt-cache"]');
  await expect(tier).toBeVisible();
  return tier;
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "no-preference", contrast: "no-preference", forcedColors: "none" });
});

test("native implicit caching explains provider ownership without invented controls or price claims", async ({ page, mount }) => {
  await using captured = await captureCacheRoute(providerIdSchema.parse("google"), "gemini-3.8-flash");
  await installCacheRoute(page, captured);
  await mount<typeof ConnectionPromptCacheStory>("tests/client/features/credentials/components/_prompt-cache-stories/ConnectionPromptCacheStory", {
    width: 486,
  });
  const tier = await openCacheTier(page);
  await expect(tier.getByText(PROMPT_CACHE_IMPLICIT_GLOSS.supported, { exact: true })).toBeVisible();
  await expect(tier.getByRole("switch")).toHaveCount(0);
  await expect(tier.getByRole("combobox")).toHaveCount(0);
  await expect(tier.getByRole("radio")).toHaveCount(0);
  await expect(tier.getByText(/a tenth/u)).toHaveCount(0);
  await page.getByRole("button", { name: new RegExp(`^${RegExp.escape(CONNECTION_EDITOR_TIER_TITLES.advanced)}`, "u") }).click();
  await expect(page.getByText(ENDPOINT_QUIRKS_LABEL, { exact: true })).toBeVisible();
  const concurrency = page.locator(`[data-fact="${factRowId(["features", "concurrency", "summarize"])}"]`);
  await expect(concurrency.getByText(String(foldFeatures(builtinProvider("google")?.features).concurrency.summarize), { exact: true })).toBeVisible();
  await concurrency.getByRole("button", { name: factOverrideName(SUMMARIZE_CONCURRENCY_NAME), exact: true }).click();
  const limit = concurrency.getByRole("textbox", { name: factYourValueName(SUMMARIZE_CONCURRENCY_NAME), exact: true });
  await limit.fill(String(SUMMARIZE_CONCURRENCY_MAX + 1));
  await expect(concurrency.getByRole("alert")).toHaveText(factMaximumLabel(String(SUMMARIZE_CONCURRENCY_MAX)));
  await expect(concurrency.getByRole("button", { name: factSaveName(SUMMARIZE_CONCURRENCY_NAME), exact: true })).toBeDisabled();
  await limit.fill(String(SUMMARIZE_CONCURRENCY_MAX));
  await expect(concurrency.getByRole("alert")).toHaveCount(0);
  await expect(concurrency.getByRole("button", { name: factSaveName(SUMMARIZE_CONCURRENCY_NAME), exact: true })).toBeEnabled();
  await concurrency.getByRole("button", { name: factSaveName(SUMMARIZE_CONCURRENCY_NAME), exact: true }).click();
  await expect(concurrency).toBeFocused();
  await expect(concurrency.getByRole("button", { name: factResetName(SUMMARIZE_CONCURRENCY_NAME), exact: true })).toBeVisible();
  await concurrency.getByRole("button", { name: factResetName(SUMMARIZE_CONCURRENCY_NAME), exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: FACT_RESET_VERB, exact: true }).click();
  await expect(concurrency).toBeFocused();
  await expect(concurrency.getByRole("button", { name: factOverrideName(SUMMARIZE_CONCURRENCY_NAME), exact: true })).toBeVisible();
  expect(captured.physicalRequests.length).toBeGreaterThan(0);
});

test("modern prefix caching retains provider minimum prose and saves the implicit-disable control", async ({ page, mount }) => {
  await using captured = await captureCacheRoute(providerIdSchema.parse(OPENAI_PROVIDER_ID), "gpt-6.2-sol", { change: { disableImplicit: true } });
  const calls = await installCacheRoute(page, captured);
  await mount<typeof ConnectionPromptCacheStory>("tests/client/features/credentials/components/_prompt-cache-stories/ConnectionPromptCacheStory", {
    width: 486,
  });
  const tier = await openCacheTier(page);
  await expect(tier.getByRole("radio")).toHaveCount(0);
  await expect(tier.getByText(/at least 30 minutes/u)).toBeVisible();
  const disable = tier.getByRole("switch", { name: itemSwitchName(PROMPT_CACHE_DISABLE_IMPLICIT_SETTING, ROUTE_LABEL), exact: true });
  await expect(disable).toBeEnabled();
  await disable.click();
  await expect(disable).toBeChecked();
  await expect.poll(() => calls.lastInput("connection.update")).toEqual(captured.expectedUpdate);
});

test("automatic placement disables manual markers but leaves applicable retention available", async ({ page, mount }) => {
  await using captured = await captureCacheRoute(providerIdSchema.parse("anthropic"), "claude-sonnet-5-5", { change: { requestAutomatic: true } });
  const calls = await installCacheRoute(page, captured);
  await mount<typeof ConnectionPromptCacheStory>("tests/client/features/credentials/components/_prompt-cache-stories/ConnectionPromptCacheStory", {
    width: 870,
  });
  const tier = await openCacheTier(page);
  // Anthropic caches only what a request marks, so the implicit line says the provider does none of its own.
  await expect(tier.getByText(PROMPT_CACHE_IMPLICIT_GLOSS.unsupported, { exact: true })).toBeVisible();
  const system = tier.getByRole("switch", { name: itemSwitchName(PROMPT_CACHE_SYSTEM_SETTING, ROUTE_LABEL), exact: true });
  const depth = tier.getByRole("textbox", { name: PROMPT_CACHE_DEPTH_NAME, exact: true });
  await expect(system).toBeEnabled();
  await expect(depth).toBeEnabled();
  const automatic = tier.getByRole("switch", { name: itemSwitchName(PROMPT_CACHE_AUTOMATIC_SETTING, ROUTE_LABEL), exact: true });
  await expect(automatic).toHaveAttribute("aria-checked", "false");
  await expect(system).toHaveAttribute("aria-checked", "true");
  await automatic.click();
  await expect(automatic).toHaveAttribute("aria-checked", "true");
  await expect(system).toBeDisabled();
  await expect(depth).toBeDisabled();
  await expect(tier.getByRole("radio").first()).toBeEnabled();
  await expect.poll(() => calls.lastInput("connection.update")).toEqual(captured.expectedUpdate);
});

// GPT-6 on Responses keeps a prefix 30 minutes, or 12 hours on the long choice (the curated OpenAI cache rows). The
// choice lists the short lifetime first.
test("a route with its own lifetimes offers both, starts on the short one and saves the long pick", async ({ page, mount }) => {
  await using captured = await captureCacheRoute(providerIdSchema.parse(OPENAI_PROVIDER_ID), "gpt-6-luna", { api: "responses", change: { ttl: "1h" } });
  const calls = await installCacheRoute(page, captured);
  await mount<typeof ConnectionPromptCacheStory>("tests/client/features/credentials/components/_prompt-cache-stories/ConnectionPromptCacheStory", {
    width: 486,
  });
  const tier = await openCacheTier(page);
  const short = tier.getByRole("radio").first();
  const long = tier.getByRole("radio").last();
  await expect(tier.getByRole("radio")).toHaveCount(2);
  await expect(short).toBeChecked();
  await expect(long).not.toBeChecked();
  await long.click();
  await expect(long).toBeChecked();
  await expect.poll(() => calls.lastInput("connection.update")).toEqual(captured.expectedUpdate);
});

// gpt-5.5 stays: the case is the earlier generation's 24h-only retention list, which GPT-6 does not carry.
test("earlier OpenAI retention offers only its supported provider choices", async ({ page, mount }) => {
  await using captured = await captureCacheRoute(providerIdSchema.parse(OPENAI_PROVIDER_ID), "gpt-5.5", { change: { retention: "24h" } });
  const calls = await installCacheRoute(page, captured);
  await mount<typeof ConnectionPromptCacheStory>("tests/client/features/credentials/components/_prompt-cache-stories/ConnectionPromptCacheStory", {
    width: 486,
  });
  const tier = await openCacheTier(page);
  await tier.getByRole("combobox", { name: promptCacheRetentionName(ROUTE_LABEL), exact: true }).click();
  await expect(page.getByRole("option", { name: PROMPT_CACHE_RETENTION_INHERIT_LABEL, exact: true })).toBeVisible();
  await expect(page.getByRole("option", { name: PROMPT_CACHE_RETENTION_IN_MEMORY_LABEL, exact: true })).toHaveCount(0);
  await page.getByRole("option", { name: PROMPT_CACHE_RETENTION_24H_LABEL, exact: true }).click();
  await expect(tier.getByRole("combobox", { name: promptCacheRetentionName(ROUTE_LABEL), exact: true })).toHaveText(PROMPT_CACHE_RETENTION_24H_LABEL);
  await expect.poll(() => calls.lastInput("connection.update")).toEqual(captured.expectedUpdate);
});

// The route's own fixed retention, declared with hits that do not extend it. The line reads the resolved plan's
// refreshOnHit, which a route with provider-managed implicit caching states; a capability cell on a route with none
// is not a resolved fact, so it stays silent.
const FIXED_RETENTION_NO_REFRESH: DeclaredCapability = {
  kind: "generation",
  generation: { turns: { explicitPromptCache: true, fixedCacheTtl: "5m", cacheRetentionRefresh: false } },
};
const NO_REFRESH_NOTICE = "Cache hits do not extend retention.";

test("a fixed-retention route whose resolved plan says hits do not extend it tells the person", async ({ page, mount }) => {
  await using captured = await captureCacheRoute(providerIdSchema.parse(OPENAI_PROVIDER_ID), "gpt-6.2-sol", { declared: FIXED_RETENTION_NO_REFRESH });
  await installCacheRoute(page, captured);
  await mount<typeof ConnectionPromptCacheStory>("tests/client/features/credentials/components/_prompt-cache-stories/ConnectionPromptCacheStory", {
    width: 870,
  });
  const tier = await openCacheTier(page);
  await expect(tier.getByText(NO_REFRESH_NOTICE)).toBeVisible();
});

test("a fixed-retention route with no resolved refresh fact stays silent about refresh", async ({ page, mount }) => {
  await using captured = await captureCacheRoute(providerIdSchema.parse("anthropic"), "claude-sonnet-5-5", { declared: FIXED_RETENTION_NO_REFRESH });
  await installCacheRoute(page, captured);
  await mount<typeof ConnectionPromptCacheStory>("tests/client/features/credentials/components/_prompt-cache-stories/ConnectionPromptCacheStory", {
    width: 870,
  });
  const tier = await openCacheTier(page);
  await expect(tier.getByText(/applied by this route/u)).toBeVisible();
  await expect(tier.getByText(NO_REFRESH_NOTICE)).toHaveCount(0);
});

test("header-requested complete-response replay is reported separately from prefix caching", async ({ page, mount }) => {
  await using captured = await captureCacheRoute(providerIdSchema.parse(OPENROUTER_PROVIDER_ID), "anthropic/claude-sonnet-5.5", { replay: "true" });
  await installCacheRoute(page, captured);
  await mount<typeof ConnectionPromptCacheStory>("tests/client/features/credentials/components/_prompt-cache-stories/ConnectionPromptCacheStory", {
    width: 870,
  });
  const tier = await openCacheTier(page);
  await expect(tier.getByText(replayLine(true, true), { exact: false })).toBeVisible();
  await expect(tier.getByText(replayLine(false, false), { exact: false })).toHaveCount(0);
});

const REPLAY_OFF_CASES = [
  { who: "the connection's headers", header: "false", setByConnection: true },
  { who: "nothing at all", header: undefined, setByConnection: false },
] as const;

for (const { who, header, setByConnection } of REPLAY_OFF_CASES) {
  test(`complete-response replay left off by ${who} says so`, async ({ page, mount }) => {
    await using captured = await captureCacheRoute(
      providerIdSchema.parse(OPENROUTER_PROVIDER_ID),
      "anthropic/claude-sonnet-5.5",
      header === undefined ? {} : { replay: header },
    );
    await installCacheRoute(page, captured);
    await mount<typeof ConnectionPromptCacheStory>("tests/client/features/credentials/components/_prompt-cache-stories/ConnectionPromptCacheStory", {
      width: 870,
    });
    const tier = await openCacheTier(page);
    await expect(tier.getByText(replayLine(false, setByConnection), { exact: false })).toBeVisible();
    await expect(tier.getByText(replayLine(false, !setByConnection), { exact: false })).toHaveCount(0);
  });
}

// NanoGPT bills a request that carries cache markers pay-as-you-go, outside a subscription, so the tier warns beside the
// switch that turns them on. A route whose markers bill as any other request carries no such warning.
const BILLING_NOTE = '[data-slot="prompt-cache-billing-note"]';

test("a NanoGPT Claude connection warns beside the caching switch that cached requests bill pay-as-you-go", async ({ page, mount }) => {
  await using captured = await captureCacheRoute(providerIdSchema.parse(NANOGPT_PROVIDER_ID), "anthropic/claude-haiku-5.5");
  await installCacheRoute(page, captured);
  await mount<typeof ConnectionPromptCacheStory>("tests/client/features/credentials/components/_prompt-cache-stories/ConnectionPromptCacheStory", {
    width: 486,
  });
  const tier = await openCacheTier(page);
  const request = tier.getByRole("switch", { name: itemSwitchName(PROMPT_CACHE_REQUEST_SETTING, ROUTE_LABEL), exact: true });
  // Nothing stored turns the markers on: the connection has not said it pays as it goes.
  await expect(request).toHaveAttribute("aria-checked", "false");
  await expect(tier.locator(BILLING_NOTE)).toBeVisible();
  await expect(tier.locator(BILLING_NOTE)).toHaveAttribute("role", "note");
});

test("a Claude connection on Anthropic shows its caching switch with no pay-as-you-go warning", async ({ page, mount }) => {
  await using captured = await captureCacheRoute(providerIdSchema.parse("anthropic"), "claude-sonnet-5-5");
  await installCacheRoute(page, captured);
  await mount<typeof ConnectionPromptCacheStory>("tests/client/features/credentials/components/_prompt-cache-stories/ConnectionPromptCacheStory", {
    width: 486,
  });
  const tier = await openCacheTier(page);
  await expect(tier.getByRole("switch", { name: itemSwitchName(PROMPT_CACHE_REQUEST_SETTING, ROUTE_LABEL), exact: true })).toBeVisible();
  await expect(tier.locator(BILLING_NOTE)).toHaveCount(0);
});

for (const width of [870, 486]) {
  test(`cache explanations retain their own prose typography and reading cap at ${width}`, async ({ page, mount }, testInfo) => {
    await using captured = await captureCacheRoute(providerIdSchema.parse(OPENROUTER_PROVIDER_ID), "anthropic/claude-sonnet-5.5", { replay: "true" });
    await installCacheRoute(page, captured);
    await mount<typeof ConnectionPromptCacheStory>("tests/client/features/credentials/components/_prompt-cache-stories/ConnectionPromptCacheStory", { width });
    const tier = await openCacheTier(page);
    await tier.evaluate(async (element) => {
      await Promise.all(
        element
          .getAnimations({ subtree: true })
          .filter((animation) => animation.effect?.getTiming().iterations !== Number.POSITIVE_INFINITY)
          .map((animation) => animation.finished),
      );
    });
    const paragraphs = tier.locator('p[data-voice="gloss"]').filter({ hasNotText: new RegExp(`^${RegExp.escape(PROMPT_CACHE_PREFIX_REQUEST_LEAD)}`, "u") });
    expect(await paragraphs.count()).toBeGreaterThan(3);
    for (const paragraph of await paragraphs.all()) {
      await expectCacheProse(paragraph);
    }
    const screenshot = testInfo.outputPath("prompt-cache.png");
    await tier.screenshot({ path: screenshot });
    await testInfo.attach("prompt-cache", { path: screenshot });
  });
}

// A route the user states caches by explicit blocks, with no fact saying how a marker is spelled: it takes no markers, so
// the turn's default is off. The tier opens on that same default.
const EXPLICIT_WITHOUT_FORMAT: DeclaredCapability = { kind: "generation", generation: { turns: { explicitPromptCache: true } } };

test("a route that cannot place markers opens with the request toggle off, the turn's own default", async ({ page, mount }) => {
  await using captured = await captureCacheRoute(providerIdSchema.parse(OPENAI_PROVIDER_ID), "cache-witness-model", { declared: EXPLICIT_WITHOUT_FORMAT });
  await installCacheRoute(page, captured);
  await mount<typeof ConnectionPromptCacheStory>("tests/client/features/credentials/components/_prompt-cache-stories/ConnectionPromptCacheStory", {
    width: 486,
  });
  const tier = await openCacheTier(page);
  await expect(tier.getByRole("switch", { name: itemSwitchName(PROMPT_CACHE_REQUEST_SETTING, ROUTE_LABEL), exact: true })).toHaveAttribute(
    "aria-checked",
    "false",
  );
});

test("a route that takes markers opens with the request toggle on", async ({ page, mount }) => {
  await using captured = await captureCacheRoute(providerIdSchema.parse("anthropic"), "claude-sonnet-5-5");
  await installCacheRoute(page, captured);
  await mount<typeof ConnectionPromptCacheStory>("tests/client/features/credentials/components/_prompt-cache-stories/ConnectionPromptCacheStory", {
    width: 486,
  });
  const tier = await openCacheTier(page);
  await expect(tier.getByRole("switch", { name: itemSwitchName(PROMPT_CACHE_REQUEST_SETTING, ROUTE_LABEL), exact: true })).toHaveAttribute(
    "aria-checked",
    "true",
  );
});
