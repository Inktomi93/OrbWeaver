// @subject packages/inference/src/backends/openai-compat/service-tier.ts
// @subject packages/inference/src/backends/openai-compat/raw-tap.ts
// A turn an OpenAI tier other than the standard one served is recorded at the standard rate, and says so. The reply's
// reported `service_tier` is the truth on both routes; with no report, the tier the connection's `extras` asked for
// stands in. A route that states no standard tier (a router, which bills and reports the tier it was asked for) never
// warns.
import type { ChatApi, ProviderId } from "@orb/contracts/inference";
import { NANOGPT_PROVIDER_ID, OPENAI_PROVIDER_ID, OPENROUTER_PROVIDER_ID, providerIdSchema, WARNING_CODE } from "@orb/contracts/inference";
import type { ChatHistoryMessage } from "@orb/inference";
import type { JsonObject } from "@orb/kit/json";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { makeChatId, openAiResponsesServer, openAiServer, transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, RUNTIME_KEY, wireConnection } from "../../roles/runtime.fixtures.ts";

const OPENAI: ProviderId = providerIdSchema.parse(OPENAI_PROVIDER_ID);
const MODEL = "gpt-6-luna";

/** The connection a case runs on; unset is the OpenAI row on {@link MODEL}. */
interface Row {
  readonly providerId: ProviderId;
  readonly model: string;
}
const OPENAI_ROW: Row = { providerId: OPENAI, model: MODEL };
/** The two routes the OpenAI row serves a chat turn on. */
type OpenAiApi = Extract<ChatApi, "chat-completions" | "responses">;
const USER_LINE: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "Hello." }] };

interface TierCase {
  readonly why: string;
  readonly api: OpenAiApi;
  readonly reported?: string;
  readonly extras?: JsonObject;
  readonly row?: Row;
  /** The tier the warning names, or `null` when the turn raises none. */
  readonly warned: string | null;
}

const CASES: readonly TierCase[] = [
  { why: "Chat reports flex", api: "chat-completions", reported: "flex", warned: "flex" },
  {
    why: "Chat reports default though extras asked flex, so the reply wins",
    api: "chat-completions",
    reported: "default",
    extras: { ["service_tier"]: "flex" },
    warned: null,
  },
  { why: "Chat reports nothing and extras asked priority", api: "chat-completions", extras: { ["service_tier"]: "priority" }, warned: "priority" },
  { why: "Chat reports nothing and extras asked auto", api: "chat-completions", extras: { ["service_tier"]: "auto" }, warned: null },
  { why: "Responses reports fast", api: "responses", reported: "fast", warned: "fast" },
  { why: "Responses reports default", api: "responses", reported: "default", warned: null },
  {
    why: "OpenRouter, asked for flex, bills the tier it served",
    api: "chat-completions",
    extras: { ["service_tier"]: "flex" },
    row: { providerId: providerIdSchema.parse(OPENROUTER_PROVIDER_ID), model: `openai/${MODEL}` },
    warned: null,
  },
  {
    why: "NanoGPT, asked for flex, bills the tier it served",
    api: "chat-completions",
    extras: { ["service_tier"]: "flex" },
    row: { providerId: providerIdSchema.parse(NANOGPT_PROVIDER_ID), model: `openai/${MODEL}` },
    warned: null,
  },
  {
    why: "DeepSeek reports its own tier word",
    api: "chat-completions",
    reported: "on_demand",
    row: { providerId: providerIdSchema.parse("deepseek"), model: "deepseek-flash" },
    warned: null,
  },
];

async function tierWarnings(api: OpenAiApi, server: { readonly execute: typeof fetch }, extras: JsonObject | undefined, row: Row): Promise<readonly unknown[]> {
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const connection = await wireConnection(root, { task: "chat", ...row, api, ...(extras === undefined ? {} : { extras }) });
  const turn = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    chatId: makeChatId(),
    params: {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [USER_LINE],
  });
  return turn.events.flatMap((event) =>
    event.kind === "warning" && event.code === WARNING_CODE.serviceTierPricedStandard
      ? [{ value: event.value, provider: event.route?.provider, api: event.route?.api }]
      : [],
  );
}

async function turnOn(api: OpenAiApi, reported: string | undefined, extras: JsonObject | undefined, row: Row): Promise<readonly unknown[]> {
  const recorded: RecordedRequest[] = [];
  const tier = reported === undefined ? {} : { serviceTier: reported };
  if (api === "responses") {
    using server = openAiResponsesServer(recorded, () => ({ kind: "text", text: "ok", ...tier }));
    return await tierWarnings(api, server, extras, row);
  }
  using server = openAiServer(recorded, () => ({ ...tier }));
  return await tierWarnings(api, server, extras, row);
}

test.for(CASES)("the standard-priced tier warning: $why", async ({ api, reported, extras, row, warned }) => {
  const warnings = await turnOn(api, reported, extras, row ?? OPENAI_ROW);
  expect(warnings).toEqual(warned === null ? [] : [{ value: warned, provider: OPENAI, api }]);
});

const OPENAI_APIS: readonly OpenAiApi[] = ["chat-completions", "responses"];

// The reported tier is server text. A server that echoes the request's key in it still raises the warning, and neither
// the warning event nor the root's log lines carry the key.
/** The turn's tier warnings, its whole event stream and the root's log lines, each as the text a reader would see. */
async function keyEchoTurn(
  api: OpenAiApi,
  server: { readonly execute: typeof fetch },
): Promise<{ readonly warned: readonly unknown[]; readonly events: string; readonly log: string }> {
  await using root = await createRuntimeRoot({ providerFetch: server.execute, logLevel: "debug" });
  const connection = await wireConnection(root, { task: "chat", ...OPENAI_ROW, api });

  const turn = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    chatId: makeChatId(),
    params: {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [USER_LINE],
  });

  return {
    warned: turn.events.filter((event) => event.kind === "warning" && event.code === WARNING_CODE.serviceTierPricedStandard),
    events: JSON.stringify(turn.events),
    log: nonEmpty(root.observability.logLines()).join("\n"),
  };
}

test.for(OPENAI_APIS)("a %s reply whose tier echoes the key warns without the key", async (api) => {
  const recorded: RecordedRequest[] = [];
  const tier = { serviceTier: `flex ${RUNTIME_KEY}` };
  const turn = await (async (): ReturnType<typeof keyEchoTurn> => {
    if (api === "responses") {
      using server = openAiResponsesServer(recorded, () => ({ kind: "text", text: "ok", ...tier }));
      return await keyEchoTurn(api, server);
    }
    using server = openAiServer(recorded, () => tier);
    return await keyEchoTurn(api, server);
  })();

  expect(turn.warned).toMatchObject([{ value: expect.stringMatching(/^flex \S+$/u), route: { provider: OPENAI, api } }]);
  expect(turn.events).not.toContain(RUNTIME_KEY);
  expect(turn.log).not.toContain(RUNTIME_KEY);
});
