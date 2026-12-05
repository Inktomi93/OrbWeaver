// One openai-compat chat turn against a scripted SSE body, shared by the refusal and unmodelled-frame cases and the
// parity register's two-package case. The reply plan owns the single scripted body (a second request, or none at all,
// fails disposal), the production root runs the turn, and a provider rejection is RETURNED rather than thrown, so a
// case reads the typed failure and a resolved case reads the turn.
import type { ConnectionTransportDoc, ProviderId } from "@orb/contracts/inference";
import { providerIdSchema } from "@orb/contracts/inference";
import type { ChatHistoryMessage, ChatResult } from "@orb/inference-next";
import { ProviderError } from "@orb/inference-next";
import type { JsonObject } from "@orb/kit/json";
import { finiteReplies } from "@orb/testkit/iso";
import { createRuntimeRoot, generationCapability, wireConnection } from "../../roles/runtime.fixtures.ts";

const USER_LINE: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "Hello." }] };
const EVENT_STREAM = { "content-type": "text/event-stream" };
const MODEL = "scripted-model";

/** The three chat dialects the refusal cases drive: the built-in OpenAI row (`@ai-sdk/openai`'s own chat model), the
 *  plain compatible row (`@ai-sdk/openai-compatible`) and OpenRouter (its own SDK). */
export const OPENAI: ProviderId = providerIdSchema.parse("openai");
export const COMPATIBLE: ProviderId = providerIdSchema.parse("custom-openai");
export const OPENROUTER: ProviderId = providerIdSchema.parse("openrouter");
const DEEPSEEK: ProviderId = providerIdSchema.parse("deepseek");

export interface ScriptedTurn {
  readonly turn: ChatResult | undefined;
  readonly rejection: ProviderError | undefined;
  /** The root's log ring when this turn ended, one JSON line per entry; `provider.*` events ride it at debug level. */
  readonly logs: readonly string[];
}

/** The refusal a case expects. A resolved turn means the case's premise fell over, and reading `.kind` off it would
 *  assert on a field that does not exist. */
export function rejected(outcome: ScriptedTurn, label: string): ProviderError {
  if (outcome.rejection === undefined) {
    throw new Error(`${label}: expected the turn to be refused, but it resolved`);
  }
  return outcome.rejection;
}

/** The resolved turn of a case that must have completed. */
export function resolved(outcome: ScriptedTurn, label: string): ChatResult {
  if (outcome.turn === undefined) {
    throw new Error(`${label}: expected the turn to resolve, but it was refused with ${outcome.rejection?.message ?? "no reason"}`);
  }
  return outcome.turn;
}

/** A chat-completions stream: one chunk per delta, a closing `stop` chunk with the usage, and the `[DONE]` line. */
export function chatCompletionsSse(deltas: readonly Record<string, unknown>[]): string {
  const chunk = (delta: Record<string, unknown>, finish: string | null, totals?: Record<string, unknown>): string =>
    `data: ${JSON.stringify({
      id: "gen-scripted",
      object: "chat.completion.chunk",
      created: 1,
      model: MODEL,
      choices: [{ index: 0, delta, ["finish_reason"]: finish }],
      ...(totals === undefined ? {} : { usage: totals }),
    })}\n\n`;
  const usage = { ["prompt_tokens"]: 10, ["completion_tokens"]: 5, ["total_tokens"]: 15 };
  return `${deltas.map((delta) => chunk(delta, null)).join("")}${chunk({}, "stop", usage)}data: [DONE]\n\n`;
}

/** One `/responses` stream frame: a JSON object that names its own type. */
export type ResponsesFrame = JsonObject & { readonly type: string };

/** A `/responses` stream: the envelope's created and completed frames around `middle`. */
export function responsesSse(middle: readonly ResponsesFrame[]): string {
  const response = { id: "resp-scripted", ["created_at"]: 1, model: MODEL };
  const frames = [
    { type: "response.created", response },
    ...middle,
    { type: "response.completed", response: { ...response, usage: { ["input_tokens"]: 10, ["output_tokens"]: 5 } } },
  ];
  return frames.map((frame) => `event: ${frame.type}\ndata: ${JSON.stringify(frame)}\n\n`).join("");
}

/** `transport` is the connection's own transport doc, so a case can mount a `responseMap` row. */
export type ScriptedRoute =
  | { readonly api: "chat-completions"; readonly providerId: ProviderId; readonly transport?: ConnectionTransportDoc }
  | { readonly api: "responses"; readonly providerId?: never; readonly transport?: never };

/** Several chat turns on ONE root, one scripted reply each in order, run through the production executor. */
export async function scriptedTurns(route: ScriptedRoute, sses: readonly string[]): Promise<readonly ScriptedTurn[]> {
  using replies = finiteReplies("openai-compat sse", sses);
  let sleepPath: string | undefined;
  await using root = await createRuntimeRoot({
    logLevel: "debug",
    providerFetch: (input, init) => {
      // A row that can sleep (vLLM) is asked whether it is asleep before each turn. The scripted server is awake, in
      // the vendor's own answer shape, and the question spends no scripted reply.
      if (sleepPath !== undefined && new URL(new Request(input, init).url).pathname.endsWith(sleepPath)) {
        return Promise.resolve(Response.json({ ["is_sleeping"]: false }));
      }
      return Promise.resolve(new Response(replies.take(), { status: 200, headers: EVENT_STREAM }));
    },
  });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: route.api === "responses" ? DEEPSEEK : route.providerId,
    model: MODEL,
    ...(route.api === "responses" ? { api: "responses" as const, declaredFeatures: {} } : {}),
    capability: generationCapability(),
    ...(route.transport === undefined ? {} : { transport: route.transport }),
  });
  sleepPath = connection.features.sleep?.isSleepingPath;
  const outcomes: ScriptedTurn[] = [];
  for (const _sse of sses) {
    try {
      const turn = await root.app.runtime.executor.runChatTurn({
        signal: new AbortController().signal,
        api: route.api,
        connection,
        params: {},
        systemPrompt: { static: "You are a fixture.", dynamic: "" },
        history: [USER_LINE],
      });
      outcomes.push({ turn, rejection: undefined, logs: root.observability.logLines(1000) });
    } catch (error) {
      if (!(error instanceof ProviderError)) {
        throw new Error(`the turn rejected with a non-provider failure: ${String(error)}`, { cause: error });
      }
      outcomes.push({ turn: undefined, rejection: error, logs: root.observability.logLines(1000) });
    }
  }
  return outcomes;
}

/** One chat turn whose single scripted reply is `sse`. */
export async function scriptedTurn(route: ScriptedRoute, sse: string): Promise<ScriptedTurn> {
  const [outcome] = await scriptedTurns(route, [sse]);
  if (outcome === undefined) {
    throw new Error("the scripted turn produced no outcome");
  }
  return outcome;
}
