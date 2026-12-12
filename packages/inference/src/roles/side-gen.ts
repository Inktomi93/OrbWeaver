// The one loop for the `summarize` and `structured` tasks on every wire: each item is one non-delivered chat turn on
// the route it composes on (`route/select.ts`), so the wire's chat path is the one request builder for both. This
// file maps an item onto a chat request with the `side-gen` posture and folds the turn back into the item; it spells
// no wire body.

import type { StructuredVehicle } from "@orb/contracts/inference";
import type { ReasoningTagPair } from "@orb/contracts/preset";
import { rolePresetParamsOf, splittableTagPair, THINK_PREFIX_DEFAULT, THINK_SUFFIX_DEFAULT } from "@orb/contracts/preset";
import type { SummarizeResult, SummarizeResultItem } from "@orb/contracts/providers";
import type { ResponseFormat } from "@orb/contracts/role-clients";
import { toError } from "@orb/kit/error-message";
import type { ChatId, ModelId } from "@orb/kit/ids";
import { PROVIDER_RESOLVE_WARNING_EVENT, providerLogger, resolvedScrubSet, scrubbedCause, scrubbedText } from "#backends/http";
import type { ProviderScrubSet, ScrubbedText, ScrubbedWarning } from "#contract";
import { ownText } from "#contract";
import { toImageUrl } from "#src/plan/media.ts";
import type { ChatHistoryMessage, ChatRequest, ChatRequestOn, ChatResult, ChatWire, GenerationObservationCallback } from "../contract/chat.ts";
import { GenerationObservationPersistenceError, holdsSession, mediaPart, textPart } from "../contract/chat.ts";
import { SIDE_GEN_POSTURE } from "../contract/chat-posture.ts";
import { ProviderError } from "../contract/errors.ts";
import type { OfferedRoute, Resolved } from "../contract/resolved.ts";
import { statedOnConnection, withPresetWindow } from "../contract/resolved.ts";
import type { StructuredRequest, SummarizeRequest } from "../contract/roles.ts";
import type { SideGenDeps, SideGenItem, WireChatTurns } from "../contract/side-gen.ts";
import type { SentIntent, WordedIntent } from "../contract/words.ts";
import { WORD_EXPANSION } from "../contract/words.ts";
import { routedChatRequest } from "../route/index.ts";

// A prose item splits inline reasoning out of its reply, on a row with no native reasoning field, with the role
// preset's tag pair, or this house pair where the role states none or one `splittableTagPair` cannot carry. A
// structured item does not: a literal tag inside a JSON string value is the payload's own content.
const PROSE_REASONING_TAGS = { prefix: THINK_PREFIX_DEFAULT, suffix: THINK_SUFFIX_DEFAULT } as const;

// Send an item's turn through the batch's own chat turn, which sits under the wire the turn's own connection is
// addressed by. The item's route was chosen among that wire's routes only, so the lookup finds it.
async function sendOn<W extends ChatWire>(turns: WireChatTurns, req: ChatRequestOn<W> & { readonly connection: { readonly wire: W } }): Promise<ChatResult> {
  const wire: W = req.connection.wire;
  const turn = turns[wire];
  if (turn === undefined) {
    const named: ChatWire = wire;
    throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`a side-generation item was routed off its batch's wire, onto ${named}` });
  }
  return await turn(req);
}

/** The tasks whose items run as side generations: each is a chat turn under the `side-gen` posture. */
export type SideGenTask = "summarize" | "structured";

/** The routes a side-generation item may be sent on: its batch runs under the connection's own wire, so an item never
 *  leaves it. */
export function sideGenReach(connection: Pick<Resolved, "wire">): (route: OfferedRoute) => boolean {
  return (route) => route.wire === connection.wire;
}

/** The request one item sends: a non-delivered chat turn on the connection's own api, with the role's params. */
export function sideGenChatRequest(args: {
  readonly connection: Resolved<"chat">;
  readonly onObservedResult?: GenerationObservationCallback | undefined;
  readonly item: SideGenItem;
  readonly params: SentIntent;
  readonly responseFormat?: ResponseFormat | undefined;
  readonly withheld?: readonly StructuredVehicle[] | undefined;
  readonly reasoningTags?: ReasoningTagPair | undefined;
  readonly chatId?: ChatId | undefined;
  readonly slopAllowNames?: readonly string[] | undefined;
  readonly signal: AbortSignal;
}): ChatRequest {
  const { connection, item } = args;
  const images = item.images ?? [];
  const common = {
    onObservedResult: args.onObservedResult,
    // A value no offered route's model takes never reaches the turn (D68); the route it is sent on drops the rest with a warning.
    params: statedOnConnection(args.params, connection),
    posture: SIDE_GEN_POSTURE,
    systemPrompt: { static: item.systemPrompt, dynamic: "" },
    ...(args.chatId !== undefined ? { chatId: args.chatId } : {}),
    ...(args.responseFormat !== undefined ? { responseFormat: args.responseFormat } : {}),
    signal: args.signal,
  } as const;
  if (holdsSession(connection)) {
    return { ...common, connection, prompt: item.userPrompt, ...(images.length > 0 ? { promptImages: images } : {}) };
  }
  const row: ChatHistoryMessage = {
    role: "user",
    content: [textPart(item.userPrompt), ...images.map((url) => mediaPart({ kind: "image", url }))],
  };
  return {
    ...common,
    connection,
    history: [row],
    ...(args.slopAllowNames !== undefined ? { slopAllowNames: args.slopAllowNames } : {}),
    ...(args.withheld !== undefined ? { withheld: args.withheld } : {}),
    ...(args.responseFormat === undefined ? { reasoningTags: splittableTagPair(args.reasoningTags) ?? PROSE_REASONING_TAGS } : {}),
  };
}

/** The item a finished turn answered: the reply, which a structured turn already folded to its payload. A refusal
 *  is never an answer, so a refused turn or a filtered finish fails the item. */
export function sideGenReplyOf(result: ChatResult, model: ModelId): string {
  const refused = result.finishReason === "filter" || result.events.some((event) => event.kind === "refusal" && !event.retried);
  if (refused) {
    throw new ProviderError({ kind: "refused", retryable: false, message: ownText`the model refused the request`, model });
  }
  return result.reply.trim();
}

// The role's params as a turn's intent, and its tag pair apart: the request names its output cap `maxTokens`.
// The batch's params. The executor expanded the request's word lists before the batch ran (`sideGenWithWords`) and
// logged the drops it named, so the params are the expanded intent with no drop left to send.
function paramsOf(req: SummarizeRequest | StructuredRequest): { readonly params: WordedIntent; readonly reasoningTags: ReasoningTagPair | undefined } {
  const { reasoningTags, wordLists: _lists, wordExtras: _extras, ...params } = rolePresetParamsOf(req);
  return { params: { ...params, ...(req.maxTokens !== undefined ? { maxOutputTokens: req.maxTokens } : {}), [WORD_EXPANSION]: [] }, reasoningTags };
}

// The batch's task is its connection's own, which the request type fixes to the task it carries.
function isStructured(req: SummarizeRequest | StructuredRequest): req is StructuredRequest {
  return req.connection.task === "structured";
}

function warningKey(warning: ScrubbedWarning): string {
  return [warning.code, warning.knob ?? "", warning.key ?? "", warning.message].join("\0");
}

function sideGenFailureOf(error: unknown, label: ScrubbedText, index: number, secrets: ProviderScrubSet): ProviderError {
  if (error instanceof GenerationObservationPersistenceError) {
    throw error;
  }
  return error instanceof ProviderError
    ? error.rewrap(ownText`${label} item ${index} failed: ${error.message}`)
    : new ProviderError({ kind: "unknown", retryable: false, message: ownText`${label} item ${index} failed`, cause: scrubbedCause(error, secrets) });
}

/**
 * Run a summarize or structured batch: each item one chat turn on the connection's own wire, under the role preset's
 * window (`withPresetWindow`), at most `concurrency` at a time, in input order. A failed item stops the batch from
 * starting more; the items already running finish, and the first failure is thrown carrying the finished items
 * (`partialItems`), so a caller re-sends only the rest. Each distinct warning is one
 * `provider.resolve-warning` line per batch, and each item one `provider.<task>-item` line.
 */
export async function runSideGen(req: SummarizeRequest | StructuredRequest, deps: SideGenDeps): Promise<SummarizeResult> {
  const { task } = req.connection;
  const responseFormat = isStructured(req) ? req.responseFormat : undefined;
  const connection = withPresetWindow({ ...req.connection, task: "chat" }, req.maxContextTokens);
  const { params, reasoningTags } = paramsOf(req);
  const log = providerLogger(deps.log, connection.wire, connection.providerId);
  const seen = new Set<string>();
  const label = ownText`${connection.providerId} ${task} (${connection.model})`;
  const base = { task, model: connection.model, hasResponseFormat: responseFormat !== undefined } as const;

  const runItem = async (index: number, input: (typeof req.inputs)[number]): Promise<SummarizeResultItem> => {
    const startedAt = deps.now();
    try {
      const images = await Promise.all((input.images ?? []).map((image) => toImageUrl(image, deps.normalize)));
      // Each item is its own turn, so each picks its own route; the backend running the batch sends on its own wire.
      const asked = sideGenChatRequest({
        connection,
        onObservedResult: req.onObservedResult,
        item: { ...input, images },
        params,
        responseFormat,
        reasoningTags,
        slopAllowNames: req.slopAllowNames,
        signal: req.signal,
      });
      const routed = routedChatRequest(asked, sideGenReach(connection));
      const result = await sendOn(deps.chatTurns, routed);
      for (const event of result.events) {
        if (event.kind === "warning" && !seen.has(warningKey(event))) {
          seen.add(warningKey(event));
          log.emit("warn", PROVIDER_RESOLVE_WARNING_EVENT, { task, model: connection.model, code: event.code, reason: event.message });
        }
      }
      const text = sideGenReplyOf(result, connection.model);
      const { tokensIn, tokensOut, costUsd, costProvenance } = result.usage;
      log.summarizeItem({
        ...base,
        index,
        durationMs: deps.now() - startedAt,
        ok: true,
        tokensIn,
        tokensOut,
        finishReason: result.stopReason === null ? null : scrubbedText(result.stopReason, resolvedScrubSet(connection)),
      });
      return { text, usage: { tokensIn, tokensOut, costUsd, costProvenance } };
    } catch (err) {
      const failure = sideGenFailureOf(err, label, index, resolvedScrubSet(connection));
      log.summarizeItem({
        ...base,
        index,
        durationMs: deps.now() - startedAt,
        ok: false,
        tokensIn: null,
        tokensOut: null,
        finishReason: null,
        errorKind: failure.kind,
      });
      throw failure;
    }
  };

  const items: SummarizeResultItem[] = [];
  const state: { failure: unknown } = { failure: undefined };
  // One iterator all workers draw from, so each item is taken once, in input order.
  const queue = req.inputs.entries();
  const worker = async (): Promise<void> => {
    for (const [index, input] of queue) {
      if (state.failure !== undefined) {
        return;
      }
      try {
        items[index] = await runItem(index, input);
        // The first failure is held, not thrown, so the items already running settle; `runSideGen` throws it after `Promise.all`.
      } catch (err) {
        state.failure ??= err;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(req.connection.features.concurrency.summarize, 1), req.inputs.length) }, () => worker()));
  if (state.failure instanceof ProviderError) {
    throw state.failure.withPartialItems(req.inputs.map((_, index) => items[index]));
  }
  if (state.failure !== undefined) {
    throw toError(state.failure);
  }
  return { items };
}
