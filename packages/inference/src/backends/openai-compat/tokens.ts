// What a word tokenizes to on one server (`features.tokenizeApi`), cached per (server URL, model, word) in memory and
// beside the endpoint facts, so neither a turn nor a restart asks twice. Ordinary tokenize failures drop the
// bias entry or banned phrase with a warning and are never cached; cancellation aborts the turn.

import type { KnobDropCause } from "@orb/contracts/chat";
import type { EndpointFeatures, TokenizeApi, WordTokens } from "@orb/contracts/inference";
import { WARNING_CODE, WIRE } from "@orb/contracts/inference";
import type { WordStatusReason } from "@orb/contracts/word-lists";
import { errorMessage } from "@orb/kit/error-message";
import { parseJsonText } from "@orb/kit/json";
import type { Clock, ScheduleOp } from "@orb/kit/time";
import { z } from "zod";
import { authHeaders, fetchJson, quotedText, requestDeadline, resolvedScrubSet, scrubbedCause, serverRootOf } from "#backends/http";
import type { FailureCause, Resolved, ResolvedSampling, ScrubbedWarning } from "#contract";
import { embedRequestTimeoutMs, ownText, ProviderError } from "#contract";
import { endpointTokensKey, endpointTokensPrefix } from "#src/contract/catalog-keys.ts";
import type { SnapshotStore } from "#src/contract/runtime.ts";
import type { MeasureTokens, TokenizeEndpoint } from "#src/contract/token-count.ts";
import { TOKEN_ID_KEY } from "#src/plan/tokenize.ts";
import { planTokenCount } from "#src/plan/tokens.ts";
import type { TokenAnswer, TokenLexicon, TokenQuery, TokenTarget } from "./contract.ts";

// One server's tokenize endpoint: where it lives under the server root, the body for one word, and the ids and
// pieces out of its answer. `wordKeysNative` = the server's own `logit_bias` takes word keys as they are.
// The keys of llama.cpp's `/tokenize` body (tools/server/server-context.cpp post_tokenize).
const LLAMA_TOKENIZE_KEYS = ["content", "add_special", "parse_special", "with_pieces", "model"] as const;
/** llama.cpp's `/tokenize` body, so a misspelled key fails `tsc`. */
type LlamaTokenizeBody = Readonly<Record<(typeof LLAMA_TOKENIZE_KEYS)[number], string | boolean>>;

interface TokenizeSpec {
  readonly path: string;
  readonly body: (word: string, model: string) => Record<string, unknown>;
  readonly read: (json: unknown) => { readonly ids: number[]; readonly pieces?: string[] | undefined };
  readonly wordKeysNative: boolean;
}

const TOKEN_ID = z.number().int().nonnegative();
const HEX = 16;
const BYTE_DIGITS = 2;
// llama.cpp sends a piece that is not valid UTF-8 as its byte values.
const llamaPieceSchema = z.union([z.string(), z.array(z.number().int())]);
const llamaTokensSchema = z.object({ tokens: z.array(z.object({ id: TOKEN_ID, piece: llamaPieceSchema }).strip()) }).strip();
const vllmTokensSchema = z.object({ tokens: z.array(TOKEN_ID), token_strs: z.array(z.string()).nullish() }).strip();
const koboldTokensSchema = z.object({ ids: z.array(TOKEN_ID) }).strip();

function pieceText(piece: z.infer<typeof llamaPieceSchema>): string {
  return typeof piece === "string" ? piece : piece.map((byte) => `<0x${byte.toString(HEX).padStart(BYTE_DIGITS, "0").toUpperCase()}>`).join("");
}

const TOKENIZE_SPECS: Readonly<Record<TokenizeApi, TokenizeSpec>> = {
  // tools/server/server-context.cpp post_tokenize; `model` routes the call in router mode.
  "llama-cpp": {
    path: "/tokenize",
    body: (word, model): LlamaTokenizeBody => ({ content: word, add_special: false, parse_special: false, with_pieces: true, model }),
    read: (json) => {
      const tokens = llamaTokensSchema.parse(json).tokens;
      return { ids: tokens.map((token) => token.id), pieces: tokens.map((token) => pieceText(token.piece)) };
    },
    wordKeysNative: true,
  },
  // vllm/entrypoints/serve/tokenize/protocol.py TokenizeCompletionRequest / TokenizeResponse.
  vllm: {
    path: "/tokenize",
    body: (word, model) => ({ model, prompt: word, add_special_tokens: false, return_token_strs: true }),
    read: (json) => {
      const parsed = vllmTokensSchema.parse(json);
      return { ids: parsed.tokens, ...(parsed.token_strs === null || parsed.token_strs === undefined ? {} : { pieces: parsed.token_strs }) };
    },
    wordKeysNative: false,
  },
  // koboldcpp.py `/api/extra/tokenize`: `special: false` adds no BOS.
  koboldcpp: {
    path: "/api/extra/tokenize",
    body: (word) => ({ prompt: word, special: false }),
    read: (json) => ({ ids: koboldTokensSchema.parse(json).ids }),
    wordKeysNative: false,
  },
};

const heldTokensSchema = z.object({ ids: z.array(TOKEN_ID), pieces: z.array(z.string()).optional() }).strip();
// Persisted as entries and held as a Map: a word is user text, so `constructor` or `__proto__` must never
// read as an object's inherited member.
const persistedSchema = z.array(z.tuple([z.string(), heldTokensSchema]));
type Cached = ReadonlyMap<string, z.infer<typeof heldTokensSchema>>;

function tokenTargetAt(endpoint: TokenizeEndpoint, connection: Resolved): TokenTarget {
  return {
    baseUrl: endpoint.serverUrl,
    model: endpoint.model,
    api: endpoint.api,
    secret: connection.credential.secret,
    headers: connection.transport?.headers,
    secrets: resolvedScrubSet(connection),
    timeoutMs: embedRequestTimeoutMs(connection.features),
  };
}

/** A connection's tokenize target, or `null` when its count plan is the estimate. */
export function tokenTargetOf(connection: Resolved): TokenTarget | null {
  const plan = planTokenCount(connection);
  return plan.mechanism === "endpoint" ? tokenTargetAt(plan.endpoint, connection) : null;
}

function tokenizeAbort(cause: FailureCause): ProviderError {
  return new ProviderError({ kind: "aborted", retryable: false, message: ownText`tokenize: request aborted`, cause });
}

interface TokenizeSend {
  readonly fetch: typeof fetch;
  readonly scheduleTimeout: ScheduleOp;
  readonly now: Clock;
}

async function requestTokens(send: TokenizeSend, target: TokenTarget, text: string, signal: AbortSignal): Promise<ReturnType<TokenizeSpec["read"]>> {
  const spec = TOKENIZE_SPECS[target.api];
  // The count runs before the turn's own idle window is armed, so a stuck server holds the turn until this deadline.
  const deadline = requestDeadline(signal, target.timeoutMs, send.scheduleTimeout);
  try {
    const result = await fetchJson({
      fetch: send.fetch,
      now: send.now,
      url: `${serverRootOf(target.baseUrl)}${spec.path}`,
      method: "POST",
      headers: authHeaders(target.secret, target.headers),
      body: spec.body(text, target.model),
      secrets: target.secrets,
      label: ownText`tokenize`,
      wire: WIRE.openaiCompat,
      signal: deadline.signal,
    });
    return spec.read(result.json);
  } finally {
    deadline.dispose();
  }
}

/** How many tokens `text` is on the server. Chat text is private turn data; the persistent logit-bias lexicon must never
 *  retain it, so this asks uncached. */
export async function countTokens(send: TokenizeSend, target: TokenTarget, text: string, signal: AbortSignal): Promise<number> {
  return (await requestTokens(send, target, text, signal)).ids.length;
}

/** The endpoint count plan's measurement on this connection. */
export function measureTokensFor(send: TokenizeSend, connection: Resolved): MeasureTokens {
  return async (endpoint, text, signal) => await countTokens(send, tokenTargetAt(endpoint, connection), text, signal);
}

export function createTokenLexicon(deps: TokenizeSend & { readonly snapshotStore: SnapshotStore }): TokenLexicon {
  const held = new Map<string, Cached>();

  const load = async (key: string): Promise<Cached> => {
    const hit = held.get(key);
    if (hit !== undefined) {
      return hit;
    }
    const raw = await deps.snapshotStore.read(key);
    const parsed = raw === null ? null : persistedSchema.safeParse(parseJsonText(raw));
    const cached: Cached = new Map(parsed?.success === true ? parsed.data : []);
    held.set(key, cached);
    return cached;
  };

  const ask = async (target: TokenTarget, word: string, signal: AbortSignal): Promise<WordTokens> => {
    try {
      const read = await requestTokens(deps, target, word, signal);
      return { ok: true, word, ids: read.ids, ...(read.pieces !== undefined ? { pieces: read.pieces } : {}) };
    } catch (err) {
      if (signal.aborted) {
        throw tokenizeAbort(scrubbedCause(err, target.secrets));
      }
      return { ok: false, word, reason: errorMessage(err) };
    }
  };

  return {
    lookup: async <T>(target: TokenTarget, { items, wordOf, signal, gate }: TokenQuery<T>): Promise<readonly TokenAnswer<T>[]> => {
      const words = items.map(wordOf);
      const key = endpointTokensKey(target.baseUrl, target.model);
      const cached = await load(key);
      const missing = [...new Set(words)].filter((word) => !cached.has(word));
      const asked = await Promise.all(
        missing.map(async (word): Promise<WordTokens> => {
          const refused = await gate?.();
          return refused === undefined ? await ask(target, word, signal) : { ok: false, word, reason: refused };
        }),
      );
      const learned = asked.filter((answer) => answer.ok);
      if (learned.length > 0) {
        // Onto what is held now, so a lookup that finished meanwhile keeps its words.
        const next = new Map(held.get(key) ?? cached);
        for (const answer of learned) {
          next.set(answer.word, { ids: answer.ids, ...(answer.pieces !== undefined ? { pieces: answer.pieces } : {}) });
        }
        held.set(key, next);
        await deps.snapshotStore.write(key, JSON.stringify([...next]));
      }
      const failed = new Map(asked.filter((answer) => !answer.ok).map((answer) => [answer.word, answer]));
      const now = held.get(key) ?? cached;
      return items.map((item) => {
        const word = wordOf(item);
        const entry = now.get(word);
        const tokens: WordTokens =
          entry === undefined
            ? (failed.get(word) ?? { ok: false, word, reason: "not tokenized" })
            : { ok: true, word, ids: entry.ids, ...(entry.pieces !== undefined ? { pieces: entry.pieces } : {}) };
        return { item, tokens };
      });
    },
    forget: async (baseUrl): Promise<void> => {
      const prefix = baseUrl === undefined ? null : endpointTokensPrefix(baseUrl);
      for (const key of held.keys()) {
        if (prefix === null || key.startsWith(prefix)) {
          held.delete(key);
        }
      }
      if (prefix !== null) {
        await deps.snapshotStore.deletePrefix(prefix);
      }
    },
  };
}

const NO_TOKENIZE_ENDPOINT = "this endpoint's row names no tokenize endpoint";

// A logit bias with its word keys made sendable on this connection: kept where the server's own `logit_bias` takes
// words, turned into each word's token ids where the server only takes ids, and dropped with a warning where the row
// names no tokenize endpoint or the word could not be tokenized. Id keys pass through.
async function resolveWordBias(args: {
  readonly sampling: ResolvedSampling;
  readonly connection: Resolved;
  readonly lexicon: TokenLexicon;
  readonly warnings: ScrubbedWarning[];
  readonly signal: AbortSignal;
}): Promise<ResolvedSampling> {
  const { sampling, connection, lexicon, warnings, signal } = args;
  const entries = Object.entries(sampling.logitBias ?? {});
  const wordEntries = entries.filter(([key]) => !TOKEN_ID_KEY.test(key));
  if (wordEntries.length === 0) {
    return sampling;
  }
  const target = tokenTargetOf(connection);
  if (target !== null && TOKENIZE_SPECS[target.api].wordKeysNative) {
    return sampling;
  }
  const ids: Record<string, number> = Object.fromEntries(entries.filter(([key]) => TOKEN_ID_KEY.test(key)));
  const answers = await tokenizedAll(lexicon, target, { items: wordEntries, wordOf: ([word]) => word, signal });
  for (const {
    item: [word, value],
    tokens,
  } of answers) {
    if (!tokens.ok) {
      warnings.push({
        code: WARNING_CODE.samplingKnobDropped,
        knob: "logitBias",
        // The word is the caller's and the reason the tokenizer's answer, so the sentence is scrubbed by the key's value.
        message: quotedText(`logitBias entry "${word}" ignored: ${tokens.reason}`, resolvedScrubSet(connection)),
      });
      continue;
    }
    for (const id of tokens.ids) {
      ids[String(id)] = value;
    }
  }
  return { ...sampling, logitBias: ids };
}

const ONE_TOKEN_ONLY = "this server bans each token of a phrase in every context, so only a one-token phrase is sent";
const SPACED_FORM_SKIPPED =
  "this server bans a phrase mid-sentence only when its space-led form has as many tokens as the bare phrase, so it would be banned only at the start of a line";

// Why one phrase cannot ride: the server's tokenizer could not answer for it, or the server cannot ban it as a sequence.
interface PhraseVerdict {
  readonly reason: string;
  readonly cause: KnobDropCause;
}

// Why each phrase cannot ride, keyed by phrase; a phrase absent from the map rides.
type PhraseVerdicts = ReadonlyMap<string, PhraseVerdict>;

const unanswered = (reason: string): PhraseVerdict => ({ reason, cause: "tokenizer" });
const unbannable = (reason: string): PhraseVerdict => ({ reason, cause: "sequence" });

// One answer per item, beside the item it answers: a row that names no tokenize endpoint answers every item with that reason.
async function tokenizedAll<T>(lexicon: TokenLexicon, target: TokenTarget | null, query: TokenQuery<T>): Promise<readonly TokenAnswer<T>[]> {
  if (target === null) {
    return query.items.map((item) => ({ item, tokens: { ok: false, word: query.wordOf(item), reason: NO_TOKENIZE_ENDPOINT } }));
  }
  return await lexicon.lookup(target, query);
}

// llama.cpp's string `logit_bias` key: only a one-token phrase keeps its meaning.
async function oneTokenVerdicts(lexicon: TokenLexicon, target: TokenTarget | null, phrases: readonly string[], signal: AbortSignal): Promise<PhraseVerdicts> {
  const answers = await tokenizedAll(lexicon, target, { items: phrases, wordOf: (phrase) => phrase, signal });
  return new Map(
    answers.flatMap(({ item: phrase, tokens }): [string, PhraseVerdict][] => {
      if (!tokens.ok) {
        return [[phrase, unanswered(tokens.reason)]];
      }
      return tokens.ids.length === 1 ? [] : [[phrase, unbannable(ONE_TOKEN_ONLY)]];
    }),
  );
}

// vLLM's `bad_words`: it tokenizes the phrase with its leading space stripped, then adds the space-led form only when
// that form is non-empty, starts on another token and has as many tokens (`SamplingParams.update_from_tokenizer`).
// Without the space-led form a phrase is never banned mid-sentence, which is where it is met.
async function spacedFormVerdicts(lexicon: TokenLexicon, target: TokenTarget | null, phrases: readonly string[], signal: AbortSignal): Promise<PhraseVerdicts> {
  const forms = phrases.map((phrase) => ({ phrase, bare: phrase.trimStart(), spaced: ` ${phrase.trimStart()}` }));
  const bareAnswers = await tokenizedAll(lexicon, target, { items: forms, wordOf: (form) => form.bare, signal });
  const answered = bareAnswers.flatMap(({ item, tokens }) => (tokens.ok ? [{ ...item, bareIds: tokens.ids }] : []));
  // The space-led form is asked only for a phrase whose bare form answered; the bare failure is the reason a phrase gives otherwise.
  const spacedAnswers = await tokenizedAll(lexicon, target, { items: answered, wordOf: (form) => form.spaced, signal });
  const unanswerable = bareAnswers.flatMap(({ item, tokens }): [string, PhraseVerdict][] => (tokens.ok ? [] : [[item.phrase, unanswered(tokens.reason)]]));
  const judged = spacedAnswers.flatMap(({ item, tokens }): [string, PhraseVerdict][] => {
    if (!tokens.ok) {
      return [[item.phrase, unanswered(tokens.reason)]];
    }
    const kept = tokens.ids[0] !== item.bareIds[0] && tokens.ids.length === item.bareIds.length;
    return kept ? [] : [[item.phrase, unbannable(SPACED_FORM_SKIPPED)]];
  });
  // The verdicts keep the order the phrases were given: the warning lists the dropped phrases in it.
  return new Map([...unanswerable, ...judged].sort(([left], [right]) => phrases.indexOf(left) - phrases.indexOf(right)));
}

type VerdictFn = (lexicon: TokenLexicon, target: TokenTarget | null, phrases: readonly string[], signal: AbortSignal) => Promise<PhraseVerdicts>;

// The check each spelling makes of a phrase before it rides; `null` sends the list whole, unchecked.
const PHRASE_VERDICTS: Readonly<Record<NonNullable<EndpointFeatures["bannedStringsSpelling"]>, VerdictFn | null>> = {
  list: null,
  "logit-bias-ban": oneTokenVerdicts,
  "vllm-bad-words": spacedFormVerdicts,
};

// The one cause a turn's banned-phrase warning carries: `tokenizer` only when no dropped phrase failed on the
// server's own rule, since a rule the user can reword around is the more useful thing to say.
function dropCause(verdicts: PhraseVerdicts): KnobDropCause {
  return [...verdicts.values()].some((verdict) => verdict.cause === "sequence") ? "sequence" : "tokenizer";
}

// The banned phrases a row's spelling honours as a phrase. A `logit-bias-ban` row keeps one-token phrases and a
// `vllm-bad-words` row the phrases vLLM also bans mid-sentence; every other phrase drops with one warning per reason,
// naming the phrases and, when some still rode, counting both sides. A `list` row and an antislop proxy send them whole.
async function resolveBannedPhrases(args: {
  readonly sampling: ResolvedSampling;
  readonly connection: Resolved;
  readonly lexicon: TokenLexicon;
  readonly warnings: ScrubbedWarning[];
  readonly signal: AbortSignal;
}): Promise<ResolvedSampling> {
  const { sampling, connection, lexicon, warnings, signal } = args;
  const phrases = sampling.bannedStrings;

  const verdictsOf = PHRASE_VERDICTS[connection.features.bannedStringsSpelling];
  if (phrases === undefined || phrases.length === 0 || connection.features.antislop || verdictsOf === null) {
    return sampling;
  }
  const verdicts = await verdictsOf(lexicon, tokenTargetOf(connection), phrases, signal);
  const kept = phrases.filter((phrase) => !verdicts.has(phrase));
  if (verdicts.size > 0) {
    // One warning for the knob, so a turn reads as one partial or whole drop however many reasons it had.
    const reasons = [...Map.groupBy(verdicts, ([, verdict]) => verdict.reason)].map(
      ([reason, dropped]) => `${dropped.map(([phrase]) => `"${phrase}"`).join(", ")}: ${reason}`,
    );
    warnings.push({
      code: WARNING_CODE.samplingKnobDropped,
      knob: "bannedStrings",
      message: quotedText(`bannedStrings phrases ignored, ${reasons.join("; ")}`, resolvedScrubSet(connection)),
      cause: dropCause(verdicts),
      ...(kept.length > 0 ? { partial: { dropped: verdicts.size, sent: kept.length } } : {}),
    });
  }
  const { bannedStrings: _all, ...rest } = sampling;
  return kept.length > 0 ? { ...rest, bannedStrings: kept } : rest;
}

// The status read's word for each reason a server's own ban drops a phrase, by the spelling that judged it.
const SEQUENCE_REASONS: Readonly<Record<keyof typeof PHRASE_VERDICTS, WordStatusReason | null>> = {
  list: null,
  "logit-bias-ban": "one-token-only",
  "vllm-bad-words": "spaced-form",
};

/** Why each phrase the row's own ban would drop cannot ride, as the status read names it; a phrase absent from the map
 *  rides. The same verdicts {@link resolveBannedPhrases} drops a turn's phrases by. */
export async function bannedPhraseReasons(
  connection: Resolved,
  lexicon: TokenLexicon,
  phrases: readonly string[],
  signal: AbortSignal,
): Promise<ReadonlyMap<string, WordStatusReason>> {
  const spelling = connection.features.bannedStringsSpelling;
  const verdictsOf = PHRASE_VERDICTS[spelling];
  const sequence = SEQUENCE_REASONS[spelling];
  if (verdictsOf === null || sequence === null || phrases.length === 0) {
    return new Map();
  }
  const verdicts = await verdictsOf(lexicon, tokenTargetOf(connection), phrases, signal);
  return new Map([...verdicts].map(([phrase, verdict]) => [phrase, verdict.cause === "sequence" ? sequence : "not-tokenized"]));
}

/** The words of a word bias the server cannot take: the ones {@link resolveWordBias} would drop because they could not
 *  be tokenized. Token-id keys and a server whose own bias takes words drop none. */
export async function untokenizedWords(
  connection: Resolved,
  lexicon: TokenLexicon,
  words: readonly string[],
  signal: AbortSignal,
): Promise<ReadonlySet<string>> {
  const wordKeys = words.filter((word) => !TOKEN_ID_KEY.test(word));
  const target = tokenTargetOf(connection);
  if (wordKeys.length === 0 || (target !== null && TOKENIZE_SPECS[target.api].wordKeysNative)) {
    return new Set();
  }
  const answers = await tokenizedAll(lexicon, target, { items: wordKeys, wordOf: (word) => word, signal });
  return new Set(answers.flatMap(({ item, tokens }) => (tokens.ok ? [] : [item])));
}

/** A turn's word-keyed logit bias and banned phrases, resolved once per turn on any openai-compatible api, from the cache
 *  where held (one tokenize call per new word). */
export async function resolveTurnWords(args: {
  readonly sampling: ResolvedSampling;
  readonly connection: Resolved;
  readonly lexicon: TokenLexicon;
  readonly warnings: ScrubbedWarning[];
  readonly signal: AbortSignal;
}): Promise<ResolvedSampling> {
  const biased = await resolveWordBias(args);
  return await resolveBannedPhrases({ ...args, sampling: biased });
}
