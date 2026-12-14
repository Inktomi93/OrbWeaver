// The native phrase ban and slop push-down (D358) on a `/chat/completions` turn: Orbweaver holds the reply back by the
// longest listed phrase, and when a listed phrase appears it cuts the reply just before it and asks again from that
// prefix as an assistant prefill, with the phrase's first token biased down for that one step. Nothing it cuts reaches
// the reader. The matcher is `@orb/kit/phrase-ban`; this file is the stream, the tokenizer and the retries.
//
// Rulings this file holds:
// - It runs only on a row whose connection opts in (`features.phraseBan`, an own-server feature, so a metered row has
//   it dropped with a warning and never retries) and that continues a trailing assistant row, takes a token-id logit
//   bias and tokenizes on its own server (`nativeBanQualifies`). Every other row sends the turn as it is, so its
//   phrases reach the server's own ban or bias, or drop with the planners' named warning.
// - A ban entry is a hard cut; a pushed-down entry (a negative word bias) is cut once per position, then kept. A boost
//   and a token-id key stay ordinary logit bias.
// - The retries are capped per reply and per position (`PHRASE_BAN_LIMITS`); a phrase kept at a cap is a named drop.
// - The result names every cut it made (`wordCuts`): the listed entry and whether it was a ban or a push-down. The entries
//   are the host's text, so the chat stores them for the host's wire record and gives the room only their counts.
// - The reply's `maxOutputTokens` caps what the reader gets: the accepted reply and the first attempt's reasoning, counted
//   on the row's own tokenizer. A token a cut threw away is not spent against it, as on the antislop proxy. The turn's
//   `tokensOut` reports every token the server generated, an aborted attempt's counted on the tokenizer too.
// - The turn's reasoning and time to first token are the first attempt's, the one the reader watched stream, answered or
//   cut. A later attempt continues mid-reply; its reasoning never streams and is never kept, so it asks with reasoning
//   off. A cut at the reply's start leaves no prefix to continue, and with thinking on the step's one token would be a
//   thought, not the reply's.
// - It runs on a turn that offers tools and judges the reply's text only. An attempt that ends in a tool call passes
//   through as it stands. A retry from the reply's start keeps the tools offered; a continuation of a cut reply drops
//   them where the route does not keep a prefill stamp beside tools (`prefillFitFor`): the server continues the
//   assistant message, so no call can open there, and the planner would otherwise unstamp it. A stated limit: a reply
//   the ban cuts continues as text, so a model that meant to call a tool after that point writes about it instead.
// - The turn's stop strings stay on the wire, so the server ends an attempt on one inside its own output. A server checks
//   only its own output, so a stop string that begins before an attempt and ends inside it is this file's: the reply
//   ends where it begins, with finish `stop`. A cut can land anywhere from the matcher's safe point on, and such a stop
//   string can begin up to its length less one before the cut, so the reader gets text only that far behind the safe
//   point until the reply settles.

import type { KnobDropCause } from "@orb/contracts/chat";
import type { ModelDelta, PrefillMode } from "@orb/contracts/inference";
import { projectGenerationUsage, WARNING_CODE } from "@orb/contracts/inference";
import type { WordCut, WordEntry, WordStatus, WordStatusReason } from "@orb/contracts/word-lists";
import { isBanEffect, NATIVE_BAN_LIMITS, WORD_EFFECT_BAN } from "@orb/contracts/word-lists";
import type { PhraseBanEntry, PhraseBanLimits, PhraseCut, PhraseKeepReason } from "@orb/kit/phrase-ban";
import { createPhraseBan } from "@orb/kit/phrase-ban";
import { NO_PROVIDER_SECRETS, quotedText } from "#backends/http";
import { acceptsAssistantPrefill } from "#capability";
import type { ChatHistoryMessage, ChatRequestOnApi, ChatResult, Resolved, ScrubbedWarning } from "#contract";
import { ownText } from "#contract";
import { EFFORT_OFF } from "#src/contract/compose.ts";
import { assertNever } from "#src/contract/errors.ts";
import { generationOf, generationReadOf } from "#src/contract/resolved.ts";
import { CHAT_BODY_KEY } from "#src/contract/wire-vocabulary.ts";
import type { SentIntent } from "#src/contract/words.ts";
import { reshapedIntent } from "#src/contract/words.ts";
import { prefillFitFor } from "#src/plan/compose.ts";
import { resolveChat } from "#src/plan/request.ts";
import { routeSendsKnob } from "#src/plan/sampling.ts";
import { TOKEN_ID_KEY } from "#src/plan/tokenize.ts";
import { userOwnedBodyKeys } from "#src/plan/turns.ts";
import type { OpenAiCompatChatDeps, TokenLexicon, TokenTarget } from "./contract.ts";
import { bannedPhraseReasons, countTokens, tokenTargetOf, untokenizedWords } from "./tokens.ts";

type ChatCompletionsRequest = ChatRequestOnApi<"chat-completions">;
type ChatCompletionsRunner = (req: ChatCompletionsRequest, deps: OpenAiCompatChatDeps) => Promise<ChatResult>;

const PHRASE_BAN_LIMITS: PhraseBanLimits = NATIVE_BAN_LIMITS;

// Whether a trailing assistant row is continued as it stands under each prefill mode. A total record, so a new mode
// fails `tsc` until it says.
const CONTINUING_PREFILLS: Readonly<Record<PrefillMode, boolean>> = {
  "continue-final-message": true,
  "prefix-flag": true,
  deliver: true,
  none: true,
  native: false,
  uncarried: false,
  "sdk-frames": false,
};

// The one step after a cut asks for one token, the one the bias steers.
const STEP_TOKENS = 1;

const SPACE = " ";

/** One listed phrase with the bias its first token takes on the step after a cut. */
interface NativeEntry extends PhraseBanEntry {
  readonly bias: number;
}

// Whether this row runs the native ban on a turn that asks nothing more of it: the row is unmetered and opts in, and its
// own server takes the continuation and the token-id bias. The status read asks this; a turn asks `nativeBanQualifies`.
function nativeBanRowQualifies(connection: Resolved): boolean {
  // The opt-in is an own-server feature, so a metered row never carries it: the fold drops it with its warning. An
  // antislop proxy enforces the phrases itself.
  if (connection.features.phraseBan !== true || connection.features.antislop || !CONTINUING_PREFILLS[connection.features.prefill]) {
    return false;
  }
  const generation = generationOf(connection);
  if (generation.sampling.logitBias !== true || generation.reasoning.mandatory === true || !acceptsAssistantPrefill(generationReadOf(connection))) {
    return false;
  }
  const owned = userOwnedBodyKeys(connection);
  if (owned.has(CHAT_BODY_KEY.messages) || owned.has(CHAT_BODY_KEY.continueFinalMessage) || owned.has(CHAT_BODY_KEY.addGenerationPrompt)) {
    return false;
  }
  return tokenTargetOf(connection) !== null;
}

// Whether this turn runs the native ban: its row does (`nativeBanRowQualifies`), and the turn asks nothing a cut would
// break (a structured reply, token scores). Tools do not stop it: a tool call is never text the ban reads.
function nativeBanQualifies(req: ChatCompletionsRequest): boolean {
  const asksMore = req.responseFormat !== undefined || req.params.logprobs !== undefined;
  return !asksMore && nativeBanRowQualifies(req.connection);
}

// The request one attempt sends: the first asks as the turn does. A later one asks with reasoning off, and one that
// continues a cut reply drops the tools where the route would otherwise unstamp the continuation.
function attemptRequest(req: ChatCompletionsRequest, first: boolean, accepted: string): ChatCompletionsRequest {
  if (first) {
    return req;
  }
  const { tools, toolChoice: _choice, ...rest } = req;
  const dropsTools = accepted.length > 0 && (tools?.length ?? 0) > 0 && !prefillFitFor(req.connection, { tools: "offered" }).honored;
  return { ...(dropsTools ? rest : req), params: unthinking(req.params) };
}

// The turn's phrases the native ban takes, and the params left for the server: the bans, and each pushed-down word.
function nativeEntriesOf(params: SentIntent): { readonly entries: readonly NativeEntry[]; readonly params: SentIntent } {
  const entries: NativeEntry[] = (params.bannedStrings ?? []).map((phrase) => ({ phrase, soft: false, bias: WORD_EFFECT_BAN }));
  const bias: Record<string, number> = {};
  for (const [key, value] of Object.entries(params.logitBias ?? {})) {
    if (value < 0 && !TOKEN_ID_KEY.test(key)) {
      entries.push({ phrase: key, soft: true, bias: value });
    } else {
      bias[key] = value;
    }
  }
  const { bannedStrings: _banned, logitBias: _bias, ...rest } = params;
  return { entries, params: reshapedIntent(params, Object.keys(bias).length > 0 ? { ...rest, logitBias: bias } : rest) };
}

// The history the next attempt continues: the accepted reply rides as the trailing assistant row, joined onto one the
// caller already ended on.
function historyWithPrefix(history: readonly ChatHistoryMessage[], prefix: string): readonly ChatHistoryMessage[] {
  if (prefix.length === 0) {
    return history;
  }
  const last = history.at(-1);
  if (last?.role === "assistant") {
    const content = typeof last.content === "string" ? [{ type: "text" as const, text: last.content }] : last.content;
    return [...history.slice(0, -1), { ...last, content: [...content, { type: "text", text: prefix }] }];
  }
  return [...history, { role: "assistant", content: [{ type: "text", text: prefix }] }];
}

// The token ids the step after a cut biases, and where the cut lands. The phrase's first token is asked bare and
// space-led; a tokenizer that spends a token on the lone space gets the cut after the whitespace instead, so the bias
// lands on the phrase and not on every space.
async function stepAfter(
  cut: PhraseCut<NativeEntry>,
  text: string,
  args: { readonly deps: OpenAiCompatChatDeps; readonly target: TokenTarget; readonly signal: AbortSignal },
): Promise<{ readonly at: number; readonly bias: Readonly<Record<string, number>> }> {
  const bare = text.slice(cut.match.start, cut.match.end).trimStart();
  const [bareAnswer, spacedAnswer] = await args.deps.tokens.lookup(args.target, {
    items: [bare, `${SPACE}${bare}`],
    wordOf: (word) => word,
    signal: args.signal,
  });
  const bias: Record<string, number> = {};
  const bareFirst = bareAnswer?.tokens.ok === true ? bareAnswer.tokens.ids[0] : undefined;
  if (bareFirst !== undefined) {
    bias[String(bareFirst)] = cut.match.entry.bias;
  }
  const spaced = spacedAnswer?.tokens.ok === true ? spacedAnswer.tokens.ids : undefined;
  const loneSpace = spaced !== undefined && bareFirst !== undefined && spaced[1] === bareFirst;
  if (loneSpace) {
    return { at: cut.match.start, bias };
  }
  if (spaced?.[0] !== undefined) {
    bias[String(spaced[0])] = cut.match.entry.bias;
  }
  return { at: cut.at, bias };
}

// A cap that kept a phrase: the cause the room reads and the server log's words. A match kept for any other reason was
// never this file's to cut, so it raises nothing (`null`).
const CAP_REASONS: Readonly<Record<PhraseKeepReason, { readonly cause: KnobDropCause; readonly why: string } | null>> = {
  released: null,
  "reply-cap": { cause: "reply-out-of-retries", why: `the reply ran out of retries (${String(PHRASE_BAN_LIMITS.maxCuts)})` },
  "position-cap": {
    cause: "kept-after-retries",
    why: `the model wrote it again after ${String(PHRASE_BAN_LIMITS.maxCutsPerPosition)} retries at one place`,
  },
  "soft-once": null,
};

function keptWarning(entry: NativeEntry, reason: PhraseKeepReason): ScrubbedWarning | null {
  const cap = CAP_REASONS[reason];
  if (cap === null) {
    return null;
  }
  return {
    code: WARNING_CODE.samplingKnobDropped,
    knob: entry.soft ? "logitBias" : "bannedStrings",
    cause: cap.cause,
    message: quotedText(`the phrase "${entry.phrase}" was kept: ${cap.why}`, NO_PROVIDER_SECRETS),
  };
}

// What the first attempt showed the reader, kept from its stream: an attempt the ban cut answers no result to read it from.
interface FirstAttempt {
  readonly reasoning: string;
  readonly ttftMs: number | null;
}

// The first attempt's part of the turn's result: its own answer's when it answered, else what its stream showed.
function firstAttemptPart(answered: ChatResult | null, shown: FirstAttempt): Pick<ChatResult, "reasoning" | "reasoningParts" | "reasoningRedacted" | "ttftMs"> {
  if (answered !== null) {
    return { reasoning: answered.reasoning, reasoningParts: answered.reasoningParts, reasoningRedacted: answered.reasoningRedacted, ttftMs: answered.ttftMs };
  }
  // A cut attempt's reasoning is the streamed prose only: the wire's replayable parts arrive on the finished answer it never sent.
  return { reasoning: shown.reasoning, reasoningParts: undefined, reasoningRedacted: false, ttftMs: shown.ttftMs };
}

// One result for the whole turn: the accepted text as the reply, the first attempt's reasoning, every attempt's usage
// summed with the aborted attempts' counted output, its warnings once each, and the last attempt's finish, or `stop`
// with no upstream word when a stop string across an attempt's start ended it.
function joinedResult(turn: BannedTurn, reply: string, end: { readonly at: number; readonly stopped: boolean }): ChatResult {
  const { results } = turn;
  const last = results.at(-1);
  if (last === undefined) {
    throw new Error("phrase ban: a turn ended with no answered attempt");
  }
  const seen = new Set<string>();
  const events = [
    ...results.flatMap((result) => result.events),
    ...turn.warnings.map((warning) => ({ kind: "warning" as const, at: end.at, ...warning })),
  ].filter((event) => {
    const key = JSON.stringify(event.kind === "warning" ? { ...event, at: 0 } : event);
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
  const usage = projectGenerationUsage(results.map((result) => result.usage));
  return {
    ...last,
    reply,
    ...firstAttemptPart(turn.firstAnswer, turn.firstShown),
    ...(end.stopped ? { finishReason: "stop" as const, stopReason: null } : {}),
    // A continuation may go without the turn's tools (`attemptRequest`), so its own `null` channel does not speak for
    // a turn whose earlier attempt carried them: that turn's tools rode, and a call would have ended it there.
    toolCalls: last.toolCalls ?? (results.some((result) => result.toolCalls !== null) ? [] : null),
    numTurns: results.reduce((sum, result) => sum + result.numTurns, 0),
    usage: {
      ...last.usage,
      ...usage,
      // The merge keeps a served model only when every attempt reported the same one, so the last attempt's scrubbed
      // word is that model.
      servedModel: usage.servedModel === null ? null : last.usage.servedModel,
      tokensOut: turn.cutTokensOut === 0 ? usage.tokensOut : (usage.tokensOut ?? 0) + turn.cutTokensOut,
    },
    logprobs: undefined,
    ...(turn.cuts.length > 0 ? { wordCuts: [...turn.cuts] } : {}),
    events,
  };
}

/** `run` with the native ban around it, on a turn whose row qualifies and that lists a phrase; any other turn goes to
 *  `run` as it is. */
export function withNativePhraseBan(run: ChatCompletionsRunner): ChatCompletionsRunner {
  return async (req, deps) => {
    if (!nativeBanQualifies(req)) {
      return await run(req, deps);
    }
    const native = nativeEntriesOf(req.params);
    const target = tokenTargetOf(req.connection);
    if (native.entries.length === 0 || target === null) {
      return await run(req, deps);
    }
    return await runBanned(run, { ...req, params: native.params }, deps, { entries: native.entries, target });
  };
}

// The stop strings the server is sent on this turn: the funnel's own resolution, which drops them on a model that takes
// none and keeps the first ones its ceiling allows.
function stopsOf(req: ChatCompletionsRequest): readonly string[] {
  const knobs = resolveChat(req.params, generationReadOf(req.connection), { posture: req.posture, route: req.connection });
  return (knobs.sampling.stop ?? []).filter((stop) => stop.length > 0);
}

// What one attempt ended with: the reply text it reached, the cut it asked for (or `null`), whether a stop string that
// spans the attempt's start ended the reply, and its result when the server answered one (an attempt this file aborted
// has none).
interface AttemptEnd {
  readonly text: string;
  readonly cut: PhraseCut<NativeEntry> | null;
  readonly stopped: boolean;
  readonly result: ChatResult | null;
}

// What one attempt's stream has shown so far. A box, not `let`s: the stream callback writes it, and TypeScript narrows a
// `let` read after an `await` to its initializer.
interface AttemptSeen {
  // The reply so far: the accepted prefix and this attempt's text, ended at a stop string that spans the attempt's start.
  text: string;
  // Everything this attempt streamed as text, the stop string and what followed it included.
  generated: string;
  // Everything this attempt streamed as reasoning: generated output too, though only the first attempt's reaches the reader.
  reasoning: string;
  cut: PhraseCut<NativeEntry> | null;
  stopped: boolean;
  deltas: number;
}

// One banned turn's state across its attempts. `released` only grows: what left for the reader is never taken back.
class BannedTurn {
  readonly #ban;
  readonly #sink: ChatCompletionsRequest["onDelta"];
  readonly #target: TokenTarget;
  readonly #stops: readonly string[];
  // The characters a stop string can begin with before the text that completes it: its length less one.
  readonly #stopHold: number;
  readonly results: ChatResult[] = [];
  readonly warnings: ScrubbedWarning[] = [];
  /** Each cut made, in order: the turn's record of what the ban caught. */
  readonly cuts: WordCut[] = [];
  /** The output of the attempts this file aborted, on a cut or a stop, counted on the row's tokenizer. */
  cutTokensOut = 0;
  /** The first attempt's own answer, or `null` when the ban cut it. */
  firstAnswer: ChatResult | null = null;
  firstShown: FirstAttempt = { reasoning: "", ttftMs: null };
  #attempts = 0;
  #released = 0;

  constructor(entries: readonly NativeEntry[], sink: ChatCompletionsRequest["onDelta"], target: TokenTarget, stops: readonly string[]) {
    this.#ban = createPhraseBan(entries, PHRASE_BAN_LIMITS);
    this.#sink = sink;
    this.#target = target;
    this.#stops = stops;
    this.#stopHold = Math.max(0, ...stops.map((stop) => stop.length - 1));
  }

  /** Every token the attempts generated so far: each answered attempt's reported tokens and each cut one's count. */
  generated(): number {
    return this.results.reduce((sum, result) => sum + (result.usage.tokensOut ?? 0), this.cutTokensOut);
  }

  /** What the reader's reply has spent of the cap: `accepted` and the first attempt's reasoning on the row's tokenizer.
   *  A tokenizer that fails right then is read as every token generated so far, which only ends the reply sooner. */
  async kept(accepted: string, deps: OpenAiCompatChatDeps, signal: AbortSignal): Promise<number> {
    const counted = `${this.firstShown.reasoning}${accepted}`;
    if (counted.length === 0) {
      return 0;
    }
    try {
      return await countTokens({ fetch: deps.transport.fetch, scheduleTimeout: deps.scheduleTimeout, now: deps.now }, this.#target, counted, signal);
    } catch (err) {
      if (signal.aborted) {
        throw err;
      }
      return this.generated();
    }
  }

  release(text: string, to: number): void {
    if (to > this.#released) {
      this.#sink?.({ kind: "text", text: text.slice(this.#released, to) });
      this.#released = to;
    }
  }

  // Checks the reply so far, names each phrase a cap kept, and answers the cut to make, if any.
  check(text: string, done: boolean): PhraseCut<NativeEntry> | null {
    const check = this.#ban.check(text, done, this.#released);
    this.warnings.push(...check.kept.flatMap(({ match, reason }) => keptWarning(match.entry, reason) ?? []));
    if (check.cut === null) {
      this.release(text, done ? check.safe : check.safe - this.#stopHold);
    }
    return check.cut;
  }

  // Where a stop string that begins before `start`, the attempt's first character, and ends past it sits in `text`, the
  // earliest one; `null` while none does. One wholly inside the attempt is the server's to stop on, and one that begins
  // in text the reader already has cannot take that text back, as a cut cannot.
  seamStop(text: string, start: number): number | null {
    for (let at = Math.max(this.#released, start - this.#stopHold); at < start; at += 1) {
      if (this.#stops.some((stop) => at + stop.length > start && text.startsWith(stop, at))) {
        return at;
      }
    }
    return null;
  }

  // Whether text that reaches `length` can still complete a stop string that begins before `start`.
  seamOpen(length: number, start: number): boolean {
    return this.#stopHold > 0 && length < start + this.#stopHold;
  }

  // One attempt from `accepted`: streamed through the ban, aborted at the first cut.
  async attempt(run: ChatCompletionsRunner, req: ChatCompletionsRequest, deps: OpenAiCompatChatDeps, accepted: string): Promise<AttemptEnd> {
    const controller = new AbortController();
    const first = this.#attempts === 0;
    this.#attempts += 1;
    const startedAt = deps.now();
    const seen: AttemptSeen = { text: accepted, generated: "", reasoning: "", cut: null, stopped: false, deltas: 0 };
    const onDelta = (delta: ModelDelta): void => {
      if (first && this.firstShown.ttftMs === null) {
        this.firstShown = { ...this.firstShown, ttftMs: deps.now() - startedAt };
      }
      switch (delta.kind) {
        case "reasoning":
          seen.reasoning += delta.text;
          seen.deltas += 1;
          if (first) {
            this.firstShown = { ...this.firstShown, reasoning: this.firstShown.reasoning + delta.text };
            this.#sink?.(delta);
          }
          return;
        case "text":
          if (seen.cut === null && !seen.stopped && this.#read(seen, delta.text, accepted.length)) {
            controller.abort();
          }
          return;
        default:
          assertNever(delta.kind, ownText`ModelDelta.kind`);
      }
    };
    const signal = AbortSignal.any([req.signal, controller.signal]);
    try {
      const result = await run({ ...attemptRequest(req, first, accepted), history: historyWithPrefix(req.history, accepted), signal, onDelta }, deps);
      this.results.push(result);
      if (first) {
        this.firstAnswer = result;
      }
      return { text: seen.text, cut: seen.cut, stopped: seen.stopped, result };
    } catch (err) {
      if ((seen.cut === null && !seen.stopped) || req.signal.aborted) {
        throw err;
      }
      this.cutTokensOut += await this.#countCut(`${seen.reasoning}${seen.generated}`, seen.deltas, deps, req.signal);
      return { text: seen.text, cut: seen.cut, stopped: seen.stopped, result: null };
    }
  }

  // Reads one text delta of an attempt that began at `start` into `seen`, and answers whether to abort the attempt.
  #read(seen: AttemptSeen, text: string, start: number): boolean {
    const open = this.seamOpen(seen.text.length, start);
    seen.text += text;
    seen.generated += text;
    seen.deltas += 1;
    const stop = open ? this.seamStop(seen.text, start) : null;
    if (stop !== null) {
      seen.text = seen.text.slice(0, stop);
      seen.stopped = true;
    }
    seen.cut = this.check(seen.text, seen.stopped);
    // A stop with no answered attempt yet is the one-token step after a cut first attempt: it ends on its own, and its
    // answer is the turn's result to build on.
    return seen.cut !== null || (seen.stopped && this.results.length > 0);
  }

  // An aborted attempt's output, its reasoning and its text, on the row's tokenizer. A tokenizer that fails right then
  // counts one token per streamed delta: an own server's unit, though one holding text back for a stop string sends
  // several tokens in one.
  async #countCut(text: string, deltas: number, deps: OpenAiCompatChatDeps, signal: AbortSignal): Promise<number> {
    try {
      return await countTokens({ fetch: deps.transport.fetch, scheduleTimeout: deps.scheduleTimeout, now: deps.now }, this.#target, text, signal);
    } catch (err) {
      if (signal.aborted) {
        throw err;
      }
      return deltas;
    }
  }
}

// The step bias at `at`: this cut's joined with every earlier cut's there, the stronger push kept for a token both name.
// The positions past `at` belonged to text the cut throws away.
function biasAtPosition(
  biasAt: Map<number, Readonly<Record<string, number>>>,
  at: number,
  bias: Readonly<Record<string, number>>,
): Readonly<Record<string, number>> {
  for (const position of [...biasAt.keys()]) {
    if (position > at) {
      biasAt.delete(position);
    }
  }
  const joined: Record<string, number> = { ...biasAt.get(at) };
  for (const [token, value] of Object.entries(bias)) {
    joined[token] = Math.min(joined[token] ?? value, value);
  }
  biasAt.set(at, joined);
  return joined;
}

// The params of the next attempt: a step asks for one token under the cut's bias; a free attempt asks for what is left.
function attemptParams(params: SentIntent, step: Readonly<Record<string, number>> | null, remaining: number | undefined): SentIntent {
  if (step !== null) {
    return reshapedIntent(params, { ...params, maxOutputTokens: STEP_TOKENS, logitBias: { ...params.logitBias, ...step } });
  }
  return remaining === undefined ? params : reshapedIntent(params, { ...params, maxOutputTokens: Math.max(remaining, STEP_TOKENS) });
}

// An attempt after the first asks with reasoning off: its reasoning is never shown or kept.
function unthinking(params: SentIntent): SentIntent {
  const { thinkingBudgetTokens: _budget, ...rest } = params;
  return reshapedIntent(params, { ...rest, effort: EFFORT_OFF });
}

// What one finished attempt means for the reply: a one-token step that ran out goes on from its token; an attempt that
// ends in a tool call passes through as it stands, since its text was read as it streamed and a cut now would throw the
// call away; any other finish ends the reply, which settles a phrase that ends it, unless a cut is due.
type AttemptVerdict =
  | { readonly kind: "stepped" }
  | { readonly kind: "ends"; readonly stopped: boolean }
  | { readonly kind: "cut"; readonly cut: PhraseCut<NativeEntry> };

function verdictOf(turn: BannedTurn, end: AttemptEnd, stepping: boolean): AttemptVerdict {
  if (end.cut === null && !end.stopped && stepping && end.result?.finishReason === "length") {
    return { kind: "stepped" };
  }
  if (end.cut === null && (end.result?.toolCalls ?? []).length > 0) {
    return { kind: "ends", stopped: false };
  }
  // A stop already settled the text.
  const cut = end.cut ?? (end.stopped ? null : turn.check(end.text, true));
  return cut === null ? { kind: "ends", stopped: end.stopped } : { kind: "cut", cut };
}

async function runBanned(
  run: ChatCompletionsRunner,
  req: ChatCompletionsRequest,
  deps: OpenAiCompatChatDeps,
  native: { readonly entries: readonly NativeEntry[]; readonly target: TokenTarget },
): Promise<ChatResult> {
  const turn = new BannedTurn(native.entries, req.onDelta, native.target, stopsOf(req));
  const cap = req.params.maxOutputTokens;
  let accepted = "";
  let step: Readonly<Record<string, number>> | null = null;
  let stopped = false;
  // Each cut position's step bias, every phrase cut there so far, so the step at a position steers off all of them.
  const biasAt = new Map<number, Readonly<Record<string, number>>>();
  attempts: while (true) {
    const remaining = cap === undefined ? undefined : cap - (await turn.kept(accepted, deps, req.signal));
    // A turn whose only attempt was cut has no answer to end on, so its step still runs, one token past a spent cap.
    if (remaining !== undefined && remaining <= 0 && turn.results.length > 0) {
      break;
    }
    const end = await turn.attempt(run, { ...req, params: attemptParams(req.params, step, remaining) }, deps, accepted);
    const verdict = verdictOf(turn, end, step !== null);
    step = null;
    switch (verdict.kind) {
      case "stepped":
        accepted = end.text;
        continue;
      case "ends":
        accepted = end.text;
        stopped = verdict.stopped;
        break attempts;
      case "cut": {
        const { cut } = verdict;
        turn.cuts.push({ phrase: cut.match.entry.phrase, reason: cut.match.entry.soft ? "push" : "ban" });
        const next = await stepAfter(cut, end.text, { deps, target: native.target, signal: req.signal });
        accepted = end.text.slice(0, next.at);
        step = biasAtPosition(biasAt, next.at, next.bias);
        continue;
      }
      default:
        assertNever(verdict, ownText`runBanned`);
    }
  }
  turn.release(accepted, accepted.length);
  return joinedResult(turn, accepted, { at: deps.now(), stopped });
}

// What the row does with one entry once the server's own verdicts are in.
interface RowRoutes {
  readonly antislop: boolean;
  readonly native: boolean;
  readonly takesBans: boolean;
  readonly takesBias: boolean;
  readonly dropped: ReadonlyMap<string, WordStatusReason>;
  readonly untokenized: ReadonlySet<string>;
}

function routeOf(entry: WordEntry, row: RowRoutes): WordStatus {
  const { phrase, effect } = entry;
  const unused = (reason: WordStatusReason): WordStatus => ({ phrase, route: "unused", reason });
  const tokenId = TOKEN_ID_KEY.test(phrase);
  if (isBanEffect(effect) && !tokenId) {
    if (row.antislop) {
      return { phrase, route: "proxy", reason: null };
    }
    if (row.native) {
      return { phrase, route: "native-ban", reason: null };
    }
    if (!row.takesBans) {
      return unused("no-ban");
    }
    const dropped = row.dropped.get(phrase);
    return dropped === undefined ? { phrase, route: "server-ban", reason: null } : unused(dropped);
  }
  if (effect < 0 && !tokenId && row.native) {
    return { phrase, route: "native-push", reason: null };
  }
  if (!row.takesBias) {
    return unused("no-bias");
  }
  return row.untokenized.has(phrase) ? unused("not-tokenized") : { phrase, route: "bias", reason: null };
}

/** What a turn on this connection does with each entry: the same rules the turn's expansion, the native ban and the
 *  planners follow, read before any turn. A metered row never uses the lists; a model that takes neither word bias nor
 *  banned phrases hides them. */
export async function wordStatusOf(
  connection: Resolved,
  entries: readonly WordEntry[],
  lexicon: TokenLexicon,
  signal: AbortSignal,
): Promise<readonly WordStatus[]> {
  const { sampling } = generationOf(connection);
  // The model must state the knob and the route's own sampling plan must send it, as the turn's expansion reads it.
  const takesBias = sampling.logitBias === true && routeSendsKnob(connection, "logitBias");
  const takesBans = sampling.bannedStrings === true && routeSendsKnob(connection, "bannedStrings");
  if (connection.provider.metered || !(takesBias || takesBans)) {
    const reason: WordStatusReason = connection.provider.metered ? "metered" : "not-taken";
    return entries.map(({ phrase }) => ({ phrase, route: "unused", reason }));
  }
  const antislop = connection.features.antislop;
  const native = nativeBanRowQualifies(connection);
  const serverBans = antislop || native || !takesBans ? [] : entries.filter(({ effect, phrase }) => isBanEffect(effect) && !TOKEN_ID_KEY.test(phrase));
  const biased = entries.filter(({ effect, phrase }) => !(isBanEffect(effect) || (native && effect < 0 && !TOKEN_ID_KEY.test(phrase))));
  const [dropped, untokenized] = await Promise.all([
    bannedPhraseReasons(
      connection,
      lexicon,
      serverBans.map(({ phrase }) => phrase),
      signal,
    ),
    takesBias
      ? untokenizedWords(
          connection,
          lexicon,
          biased.map(({ phrase }) => phrase),
          signal,
        )
      : Promise.resolve(new Set<string>()),
  ]);
  const row: RowRoutes = { antislop, native, takesBans, takesBias, dropped, untokenized };
  return entries.map((entry) => routeOf(entry, row));
}
