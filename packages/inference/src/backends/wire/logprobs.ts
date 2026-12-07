// backends/wire/logprobs — token logprobs in each wire's own words. The funnel decided the depth
// (`ResolvedChatKnobs.logprobs`); this file spells the ask into a body and reads the vendor's answer off the raw frames
// into one `TokenLogprob` list. The SDKs are never asked: `@ai-sdk/openai` drops the option on a model its own catalog
// calls a reasoning model, the compatible package and `@ai-sdk/google` model no such option, and none of the three
// hands the scores back on every route. The raw-chunk tap (`includeRawChunks`) is the one reader on every wire.
//
// The shapes, per wire, streamed:
// - chat completions: `choices[].logprobs.content[]`, each `{token, logprob, top_logprobs[]}` (OpenAI, OpenRouter,
//   DeepSeek: `docs/law/openai-api-surface.md`). DeepSeek's `logprobs.reasoning_content` scores the thinking, not the
//   reply, and is not read.
// - Responses: each `response.output_text.delta` frame's `logprobs[]`, the same token shape. The `done` frames repeat
//   the whole list, so only the deltas are read.
// - Gemini: each chunk's `candidates[].logprobsResult`, a `chosenCandidates[]` list beside a `topCandidates[]` list of
//   the same length, each candidate `{token, logProbability}` (https://ai.google.dev/api/generate-content).

import type { TokenLogprob } from "@orb/contracts/chat";
import type { ChatApi } from "@orb/contracts/inference";
import { isPlainObject } from "@orb/kit/guards";
import { z } from "zod";
import type { DrainCallbacks } from "#src/contract/v4.ts";

/** The chat-completions body keys that ask for logprobs and their depth. */
const CHAT_LOGPROBS_KEY = "logprobs";
const TOP_LOGPROBS_KEY = "top_logprobs";
/** The Responses `include` member that asks for each output text's logprobs. */
const RESPONSES_LOGPROBS_INCLUDE = "message.output_text.logprobs";
const INCLUDE_KEY = "include";
const RESPONSES_TEXT_DELTA = "response.output_text.delta";
/** Gemini's `generationConfig` switch and depth (`logprobs` is read only beside `responseLogprobs: true`). */
const GENERATION_CONFIG_KEY = "generationConfig";
const GOOGLE_LOGPROBS_SWITCH = "responseLogprobs";
const GOOGLE_LOGPROBS_DEPTH = "logprobs";

/** The apis whose bodies this file spells. Anthropic's Messages and the Agent SDK return no logprobs, so no route on
 *  them states the capability and the funnel never hands them a depth. */
const LOGPROB_APIS = ["chat-completions", "responses", "google-generative-ai"] as const satisfies readonly ChatApi[];
type LogprobApi = (typeof LOGPROB_APIS)[number];

/** A chat-completions body's ask: both keys, or nothing where the turn asked for none. */
export function chatLogprobsBody(depth: number | undefined): Record<string, unknown> {
  return depth === undefined ? {} : { [CHAT_LOGPROBS_KEY]: true, [TOP_LOGPROBS_KEY]: depth };
}

/** A Responses body with the ask merged in: the depth, and the include member beside whatever the SDK already listed. */
export function withResponsesLogprobs(body: Record<string, unknown>, depth: number | undefined): Record<string, unknown> {
  if (depth === undefined) {
    return body;
  }
  const listed = Array.isArray(body[INCLUDE_KEY]) ? body[INCLUDE_KEY] : [];
  return { ...body, [TOP_LOGPROBS_KEY]: depth, [INCLUDE_KEY]: [...listed, RESPONSES_LOGPROBS_INCLUDE] };
}

/** A GenerateContent body with the ask merged into its `generationConfig`. */
export function withGoogleLogprobs(body: Record<string, unknown>, depth: number | undefined): Record<string, unknown> {
  if (depth === undefined) {
    return body;
  }
  const config = body[GENERATION_CONFIG_KEY];
  return { ...body, [GENERATION_CONFIG_KEY]: { ...(isPlainObject(config) ? config : {}), [GOOGLE_LOGPROBS_SWITCH]: true, [GOOGLE_LOGPROBS_DEPTH]: depth } };
}

const alternativeSchema = z.looseObject({ token: z.string(), logprob: z.number() });
const openAiTokenSchema = z.looseObject({ token: z.string(), logprob: z.number(), ["top_logprobs"]: z.array(alternativeSchema).nullish() });
const chatChunkSchema = z.looseObject({
  choices: z.array(z.looseObject({ logprobs: z.looseObject({ content: z.array(openAiTokenSchema).nullish() }).nullish() })).nullish(),
});
const responsesFrameSchema = z.looseObject({ type: z.string(), logprobs: z.array(openAiTokenSchema).nullish() });
const googleCandidateSchema = z.looseObject({ token: z.string(), logProbability: z.number() });
const googleChunkSchema = z.looseObject({
  candidates: z
    .array(
      z.looseObject({
        logprobsResult: z
          .looseObject({
            chosenCandidates: z.array(googleCandidateSchema).nullish(),
            topCandidates: z.array(z.looseObject({ candidates: z.array(googleCandidateSchema).nullish() })).nullish(),
          })
          .nullish(),
      }),
    )
    .nullish(),
});

function openAiTokens(tokens: readonly z.infer<typeof openAiTokenSchema>[]): TokenLogprob[] {
  return tokens.map(({ token, logprob, top_logprobs: top }) => ({
    token,
    logprob,
    top: (top ?? []).map((alternative) => ({ token: alternative.token, logprob: alternative.logprob })),
  }));
}

// The scored tokens one raw frame carries, per api. The first choice and candidate only: a turn asks for one reply.
const READERS: { readonly [A in LogprobApi]: (raw: unknown) => readonly TokenLogprob[] } = {
  "chat-completions": (raw) => openAiTokens(chatChunkSchema.safeParse(raw).data?.choices?.[0]?.logprobs?.content ?? []),
  responses: (raw) => {
    const frame = responsesFrameSchema.safeParse(raw).data;
    return frame?.type === RESPONSES_TEXT_DELTA ? openAiTokens(frame.logprobs ?? []) : [];
  },
  "google-generative-ai": (raw) => {
    const result = googleChunkSchema.safeParse(raw).data?.candidates?.[0]?.logprobsResult;
    const top = result?.topCandidates ?? [];
    return (result?.chosenCandidates ?? []).map((chosen, step) => ({
      token: chosen.token,
      logprob: chosen.logProbability,
      top: (top[step]?.candidates ?? []).map((candidate) => ({ token: candidate.token, logprob: candidate.logProbability })),
    }));
  },
};

/** One attempt's reader of the scored tokens: fed every raw frame, it holds the reply's tokens in arrival order. */
export interface LogprobTap {
  readonly onRaw: NonNullable<DrainCallbacks["onRaw"]>;
  /** The tokens the frames carried, or `undefined` when they carried none. */
  readonly tokens: () => readonly TokenLogprob[] | undefined;
}

/** A tap for one attempt on `api`. A turn that asked for no depth reads nothing. */
export function logprobTap(api: LogprobApi, depth: number | undefined): LogprobTap {
  const tokens: TokenLogprob[] = [];
  return {
    onRaw: (raw): void => {
      if (depth !== undefined) {
        tokens.push(...READERS[api](raw));
      }
    },
    tokens: () => (tokens.length === 0 ? undefined : tokens),
  };
}
