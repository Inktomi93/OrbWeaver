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
// - An attempt this file aborts reports no usage of its own: the server answered no body to count. On an unmetered
//   row no cost rides on it.

import type { ModelDelta, PrefillMode, ResolvedWarning } from "@orb/contracts/inference";
import { acceptsAssistantPrefill, projectGenerationUsage, TOKEN_ID_KEY, WARNING_CODE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { WordEntry, WordStatus, WordStatusReason } from "@orb/contracts/word-lists";
import { isBanEffect, NATIVE_BAN_LIMITS, WORD_EFFECT_BAN } from "@orb/contracts/word-lists";
import type { PhraseBanEntry, PhraseBanLimits, PhraseCut, PhraseKeepReason } from "@orb/kit/phrase-ban";
import { createPhraseBan } from "@orb/kit/phrase-ban";
import type { ChatHistoryMessage, ChatRequestOnApi, ChatResult, Resolved } from "#contract";
import { generationOf, generationReadOf } from "#src/contract/resolved.ts";
import { CHAT_BODY_KEY } from "#src/contract/wire-vocabulary.ts";
import { userOwnedBodyKeys } from "#src/plan/turns.ts";
import type { OpenAiCompatChatDeps, TokenLexicon, TokenTarget } from "./contract.ts";
import { bannedPhraseReasons, tokenTargetOf, untokenizedWords } from "./tokens.ts";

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

/** Whether this row runs the native ban on a turn that asks nothing more of it: the row is unmetered and opts in, and its
 *  own server takes the continuation and the token-id bias. The status read asks this; a turn asks
 *  {@link nativeBanQualifies}. */
export function nativeBanRowQualifies(connection: Resolved): boolean {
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

/**
 * Whether this turn runs the native ban: its row does ({@link nativeBanRowQualifies}), and the turn asks nothing a cut
 * would break (tools, a structured reply, token scores).
 */
export function nativeBanQualifies(req: ChatCompletionsRequest): boolean {
  const asksMore = (req.tools?.length ?? 0) > 0 || req.responseFormat !== undefined || req.params.logprobs !== undefined;
  return !asksMore && nativeBanRowQualifies(req.connection);
}

/** The turn's phrases the native ban takes, and the params left for the server: the bans, and each pushed-down word. */
export function nativeEntriesOf(params: UserIntent): { readonly entries: readonly NativeEntry[]; readonly params: UserIntent } {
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
  return { entries, params: Object.keys(bias).length > 0 ? { ...rest, logitBias: bias } : rest };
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

const CAP_REASONS: Partial<Readonly<Record<PhraseKeepReason, string>>> = {
  "reply-cap": `the reply ran out of retries (${String(PHRASE_BAN_LIMITS.maxCuts)})`,
  "position-cap": `the model wrote it again after ${String(PHRASE_BAN_LIMITS.maxCutsPerPosition)} retries at one place`,
};

function keptWarning(entry: NativeEntry, reason: PhraseKeepReason): ResolvedWarning | null {
  const why = CAP_REASONS[reason];
  if (why === undefined) {
    return null;
  }
  return {
    code: WARNING_CODE.samplingKnobDropped,
    knob: entry.soft ? "logitBias" : "bannedStrings",
    message: `the phrase "${entry.phrase}" was kept: ${why}`,
  };
}

// One result for the whole turn: the accepted text as the reply, the first attempt's reasoning, every attempt's usage
// summed and its warnings once each, and the last attempt's finish.
function joinedResult(results: readonly ChatResult[], reply: string, warnings: readonly ResolvedWarning[], at: number): ChatResult {
  const [first] = results;
  const last = results.at(-1);
  if (first === undefined || last === undefined) {
    throw new Error("phrase ban: a turn ended with no answered attempt");
  }
  const seen = new Set<string>();
  const events = [...results.flatMap((result) => result.events), ...warnings.map((warning) => ({ kind: "warning" as const, at, ...warning }))].filter(
    (event) => {
      const key = JSON.stringify(event.kind === "warning" ? { ...event, at: 0 } : event);
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    },
  );
  const usage = projectGenerationUsage(results.map((result) => result.usage));
  return {
    ...last,
    reply,
    reasoning: first.reasoning,
    reasoningParts: first.reasoningParts,
    reasoningRedacted: first.reasoningRedacted,
    ttftMs: first.ttftMs,
    numTurns: results.reduce((sum, result) => sum + result.numTurns, 0),
    usage: { ...last.usage, ...usage },
    logprobs: undefined,
    events,
  };
}

/** `run` with the native ban around it, on a turn {@link nativeBanQualifies} admits that lists a phrase; any other turn
 *  goes to `run` as it is. */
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

// What one attempt ended with: the reply text it reached, the cut it asked for (or `null`), and its result when the
// server answered one (an attempt this file aborted has none).
interface AttemptEnd {
  readonly text: string;
  readonly cut: PhraseCut<NativeEntry> | null;
  readonly result: ChatResult | null;
}

// One banned turn's state across its attempts. `released` only grows: what left for the reader is never taken back.
class BannedTurn {
  readonly #ban;
  readonly #sink: ChatCompletionsRequest["onDelta"];
  readonly results: ChatResult[] = [];
  readonly warnings: ResolvedWarning[] = [];
  #released = 0;

  constructor(entries: readonly NativeEntry[], sink: ChatCompletionsRequest["onDelta"]) {
    this.#ban = createPhraseBan(entries, PHRASE_BAN_LIMITS);
    this.#sink = sink;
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
      this.release(text, check.safe);
    }
    return check.cut;
  }

  // One attempt from `accepted`: streamed through the ban, aborted at the first cut.
  async attempt(run: ChatCompletionsRunner, req: ChatCompletionsRequest, deps: OpenAiCompatChatDeps, accepted: string): Promise<AttemptEnd> {
    const controller = new AbortController();
    const first = this.results.length === 0;
    // A box, not `let`s: the stream callback writes it, and TypeScript narrows a `let` read after an `await` to its
    // initializer.
    const seen: { text: string; cut: PhraseCut<NativeEntry> | null } = { text: accepted, cut: null };
    const onDelta = (delta: ModelDelta): void => {
      if (delta.kind !== "text") {
        // A continuation's reasoning restarts mid-reply; only the first attempt's is the turn's.
        if (first) {
          this.#sink?.(delta);
        }
        return;
      }
      if (seen.cut === null) {
        seen.text += delta.text;
        seen.cut = this.check(seen.text, false);
        if (seen.cut !== null) {
          controller.abort();
        }
      }
    };
    const signal = AbortSignal.any([req.signal, controller.signal]);
    try {
      const result = await run({ ...req, history: historyWithPrefix(req.history, accepted), signal, onDelta }, deps);
      this.results.push(result);
      return { ...seen, result };
    } catch (err) {
      if (seen.cut === null || req.signal.aborted) {
        throw err;
      }
      return { ...seen, result: null };
    }
  }
}

// The params of the next attempt: a step asks for one token under the cut's bias; a free attempt asks for what is left.
function attemptParams(params: UserIntent, step: Readonly<Record<string, number>> | null, remaining: number | undefined): UserIntent {
  if (step !== null) {
    return { ...params, maxOutputTokens: STEP_TOKENS, logitBias: { ...params.logitBias, ...step } };
  }
  return remaining === undefined ? params : { ...params, maxOutputTokens: remaining };
}

async function runBanned(
  run: ChatCompletionsRunner,
  req: ChatCompletionsRequest,
  deps: OpenAiCompatChatDeps,
  native: { readonly entries: readonly NativeEntry[]; readonly target: TokenTarget },
): Promise<ChatResult> {
  const turn = new BannedTurn(native.entries, req.onDelta);
  const cap = req.params.maxOutputTokens;
  let accepted = "";
  let step: Readonly<Record<string, number>> | null = null;
  for (;;) {
    const spent = turn.results.reduce((sum, result) => sum + (result.usage.tokensOut ?? 0), 0);
    const remaining = cap === undefined ? undefined : cap - spent;
    if (remaining !== undefined && remaining <= 0) {
      break;
    }
    const end = await turn.attempt(run, { ...req, params: attemptParams(req.params, step, remaining) }, deps, accepted);
    // The one-token step ran out of its token: the reply goes on from it, still unsettled at its end.
    const stepped = end.cut === null && step !== null && end.result?.finishReason === "length";
    step = null;
    if (stepped) {
      accepted = end.text;
      continue;
    }
    // Any other finish ends the reply, which settles a phrase that ends it.
    const cut = end.cut ?? turn.check(end.text, true);
    if (cut === null) {
      accepted = end.text;
      break;
    }
    const next = await stepAfter(cut, end.text, { deps, target: native.target, signal: req.signal });
    accepted = end.text.slice(0, next.at);
    step = next.bias;
  }
  turn.release(accepted, accepted.length);
  return joinedResult(turn.results, accepted, turn.warnings, deps.now());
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
  const takesBias = sampling.logitBias === true;
  const takesBans = sampling.bannedStrings === true;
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
