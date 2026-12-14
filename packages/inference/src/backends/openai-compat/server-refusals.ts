// The failure reading every generating api on this wire (chat-completions and responses) shares: one classifier, and
// the refusals read from the server's row, the error spellings it states (`features.errorSpellings`) re-voiced as the fix
// they need. A server that states no spelling has its errors read by the shared classifier only, so one server's error
// prose never names another server's fix.
//
// A reply spelling is a server's fixed notice that arrives as a 200 reply instead of an error. It is matched as an
// exact prefix of the whole reply, and only when the reply carries no token usage, so a model that merely mentions the
// notice's words is never refused. This is a vendor error signature on the row that states it, not a read of model prose.

import type { LanguageModelV4Usage } from "@ai-sdk/provider";
import type { ErrorSpelling, RoleHandling, ServerFactFix, WireSchemaMode } from "@orb/contracts/inference";
import { DEFAULT_SAMPLER_KEYS, roleLevelFor } from "@orb/contracts/inference";
import { errorMessage } from "@orb/kit/error-message";
import type { Clock } from "@orb/kit/time";
import { extractHttpErrorDiagnostic, NO_PROVIDER_SECRETS, refusedRequestFieldOf, scrubbedText, typedTurnFailure } from "#backends/http";
import type { ProviderErrorKind, ProviderScrubSet, Resolved, ScrubbedText } from "#contract";
import { generationReadOf, ownText, ProviderError } from "#contract";
import type { ProviderLogger } from "#src/contract/http.ts";
import { refusedFieldFact, stricterRoleHandling } from "#src/plan/server-fact.ts";

// The server's own text for a refusal this file re-voices, so a reader can still see what it said.
const SERVER_DETAIL_LIMIT = 200;
// A reply notice is shown whole, because its words are the fix; the bound only stops a runaway reply.
const REPLY_NOTICE_LIMIT = 1000;

// LiteRouter's chat-memory setup notice opens with these two lines on every model id it answers for; the rest names the
// model, the dashboard page and the context-variant ids. Recorded in `docs/law/literouter-api-surface.md`, "Context
// trimming and chat memory" and its probe log. Both lines are matched: a chat that already holds the notice as a reply
// can lead a model to copy its heading.
const LITEROUTER_MEMORY_NOTICE_PREFIX = "**Chat memory setup required for this model**\n\n[LiteRouter] Please log in to your LiteRouter dashboard";

/** What a chat template's role refusal says. The fix is the `roles` fact beside it, which the client words from its own labels. */
export const CHAT_TEMPLATE_ROLES_REFUSAL = "the model's chat template refused this conversation's message roles";

interface ErrorWordsRefusal {
  readonly on: "error";
  // What the refusal is: a request the server will not take, or a reply the output cap ended.
  readonly kind: Extract<ProviderErrorKind, "invalid" | "max_output">;
  // The server's words for this refusal.
  readonly words: RegExp;
  // The fix, in the reader's words.
  readonly message: ScrubbedText;
  // Whether the turn could have drawn it: the jinja refusal answers only a turn that carries tools.
  readonly applies: (turn: { readonly carriesTools: boolean }) => boolean;
  // The connection fact the refusal names, which a stricter statement on the connection fixes.
  readonly fact?: Extract<ServerFactFix["kind"], "roles" | "tools-off">;
}

interface ReplyNoticeRefusal {
  readonly on: "reply";
  // The notice's fixed opening, matched against the start of the whole reply.
  readonly prefix: string;
  // What happened, in the reader's words; the notice itself follows as the server's words.
  readonly message: ScrubbedText;
}

type SpelledRefusal = ErrorWordsRefusal | ReplyNoticeRefusal;

const SPELLED_REFUSALS: Readonly<Record<ErrorSpelling, SpelledRefusal>> = {
  // llama.cpp refuses `tools[]` under `--no-jinja` while its `/props` still reports the template's tool support, so
  // the reader cannot see it coming; the 400 is the first signal and it must read as the fix.
  "llama-cpp-jinja": {
    on: "error",
    kind: "invalid",
    words: /requires --jinja flag/iu,
    message: ownText`this llama.cpp server runs without --jinja, so tool calls are off; start it with --jinja`,
    applies: ({ carriesTools }) => carriesTools,
    fact: "tools-off",
  },
  // The words the common templates raise with (Qwen's "System message must be at the beginning.", Llama and Mistral's
  // "roles must alternate"). llama.cpp, vLLM and Ollama render the template server-side and hand the exception back.
  // The fix is the `roles` fact: the client names the control that decides where a system row may sit.
  "chat-template-roles": {
    on: "error",
    kind: "invalid",
    words: /system message must be at the beginning|roles must alternate|unexpected message role|system role (?:is )?not supported/iu,
    message: ownText`${CHAT_TEMPLATE_ROLES_REFUSAL}`,
    applies: () => true,
    fact: "roles",
  },
  // At the dashboard's default memory settings, a plain or `:metered` id answers every turn with this notice, `stop`
  // and zero usage; a stream carries no usage frame at all.
  "literouter-memory-notice": {
    on: "reply",
    prefix: LITEROUTER_MEMORY_NOTICE_PREFIX,
    message: ownText`LiteRouter sent its chat-memory setup notice instead of a reply, so nothing was saved`,
  },
  // LiteRouter wraps a reply whose reasoning used up the output cap as a 502 after its own provider attempts
  // (`docs/law/literouter-api-surface.md`, "Streaming" and its probe log). The same turn under the same cap fails the same
  // way, so it is the cap, never a retry.
  "literouter-reasoning-cap": {
    on: "error",
    kind: "max_output",
    words: /output token limit was exhausted by model reasoning/iu,
    message: ownText`the model spent the whole output cap reasoning and wrote no answer`,
    applies: () => true,
  },
};

function upstreamText(error: unknown): string {
  const diag = extractHttpErrorDiagnostic(error, NO_PROVIDER_SECRETS);
  return `${diag.body ?? ""} ${diag.cause ?? ""} ${errorMessage(error)}`;
}

interface SpelledRefusalArgs {
  readonly connection: Pick<Resolved, "features">;
  readonly error: unknown;
  readonly classified: ProviderError;
  readonly label: ScrubbedText;
  readonly secrets: ProviderScrubSet;
  readonly carriesTools: boolean;
  // The message-handling level the turn ran at, which a roles fix tightens past.
  readonly roleLevel: () => RoleHandling;
}

// The fact a spelled refusal states: the next role level stricter than the one the turn ran, while one exists, or the
// server's lack of tools.
function spelledFact(refusal: ErrorWordsRefusal, roleLevel: () => RoleHandling): ServerFactFix | undefined {
  switch (refusal.fact) {
    case undefined:
      return undefined;
    case "tools-off":
      return { kind: "tools-off" };
    case "roles": {
      const floor = stricterRoleHandling(roleLevel());
      return floor === undefined ? undefined : { kind: "roles", floor };
    }
    default:
      return refusal.fact satisfies never;
  }
}

// The first refusal the server's stated spellings recognize in this error, as the fix it needs and of the row's kind:
// not retryable (the same turn fails the same way), with the matched words quoted. `null` when none matches.
function spelledServerRefusal(args: SpelledRefusalArgs): ProviderError | null {
  const text = upstreamText(args.error);
  for (const spelling of args.connection.features.errorSpellings ?? []) {
    const refusal = SPELLED_REFUSALS[spelling];
    if (refusal.on !== "error" || !refusal.applies({ carriesTools: args.carriesTools })) {
      continue;
    }
    const match = refusal.words.exec(text);
    if (match !== null) {
      const serverFact = spelledFact(refusal, args.roleLevel);
      return new ProviderError({
        ...args.classified.carried(),
        kind: refusal.kind,
        retryable: false,
        detail: ownText`${spelling}`,
        // Scrubbed whole, then bounded: a bound first could cut a key the scrub then cannot spell.
        message: ownText`${args.label}: ${refusal.message} (the server said: ${scrubbedText(match[0], args.secrets, SERVER_DETAIL_LIMIT)})`,
        serverFact,
        cause: args.classified,
      });
    }
  }
  return null;
}

interface TurnFailureContext {
  readonly connection: Pick<Resolved, "features" | "model" | "wire" | "capability" | "facts" | "connectionId">;
  readonly label: ScrubbedText;
  readonly secrets: ProviderScrubSet;
  readonly log: ProviderLogger;
  // The structured plan's schema mode, read when the vendor refuses the schema.
  readonly mode: WireSchemaMode;
  readonly carriesTools: boolean;
  // The preset's message-handling knob, which the turn ran clamped to the model's floor (`roleLevelFor`).
  readonly roleHandling: RoleHandling | undefined;
  readonly now: Clock;
}

// A request the server refused by field: the 4xx body names a field this request sent, and it is one the connection can
// stop sending. Each sampler is matched by the key it rode under on this route, so a renamed sampler is found by its name.
function withRefusedField(classified: ProviderError, error: unknown, connection: Pick<Resolved, "features">): ProviderError {
  const field = classified.kind === "invalid" ? refusedRequestFieldOf(error) : undefined;
  const serverFact = field === undefined ? null : refusedFieldFact(field, { ...DEFAULT_SAMPLER_KEYS, ...connection.features.samplerKeys });
  return serverFact === null ? classified : new ProviderError({ ...classified.carried(), message: classified.message, serverFact, cause: classified.cause });
}

/** The one reading of a turn's failure on this wire, for the retry policy and for the caller: a `ProviderError` the
 *  stream drain already typed passes through, else the HTTP failure is classified, its schema refusal named, and a
 *  spelling the server states re-voiced as its fix.
 *
 *  @remarks SECURITY: a 403 stays `auth_failed` here. Whether it strikes the stored key is the executor's one decision
 *  for every wire and task (the `settleFailure` step of `packages/inference/src/roles/executor.ts`), which re-voices a 403 that
 *  judges nothing as a refusal. */
export function turnFailureClassifier(ctx: TurnFailureContext): (err: unknown) => ProviderError {
  const { connection, label, secrets } = ctx;
  const roleLevel = (): RoleHandling => roleLevelFor(generationReadOf(connection, label), ctx.roleHandling);
  return (err) => {
    if (err instanceof ProviderError) {
      return err;
    }
    const classified = typedTurnFailure(err, { label, secrets, wire: connection.wire, now: ctx.now, log: ctx.log, model: connection.model, mode: ctx.mode });
    return (
      spelledServerRefusal({ connection, error: err, classified, label, secrets, carriesTools: ctx.carriesTools, roleLevel }) ??
      withRefusedField(classified, err, connection)
    );
  };
}

// Whether the reply carried any token count: a notice the server wrote itself reports none.
function reportsTokens(usage: LanguageModelV4Usage | undefined): boolean {
  return (usage?.inputTokens.total ?? 0) > 0 || (usage?.outputTokens.total ?? 0) > 0;
}

interface ReplyRefusalArgs {
  readonly connection: Pick<Resolved, "features">;
  readonly reply: string;
  readonly usage: LanguageModelV4Usage | undefined;
  readonly label: ScrubbedText;
  readonly secrets: ProviderScrubSet;
}

/** The refusal a reply spelling the server states recognizes in a finished 200 reply: the reply opens with the
 *  notice's fixed prefix and reports no tokens. Not retryable, because the server answers the same way until its user
 *  changes a setting; the notice is quoted whole as the server's words and names that setting. `null` when none matches.
 *  Deltas already streamed are withdrawn by the thrown turn: `packages/server/src/domain/chat/engine/engine.ts` commits
 *  nothing for it, and `packages/client/src/state/chat-stream.ts` drops a ghost no commit claimed. */
export function spelledReplyRefusal(args: ReplyRefusalArgs): ProviderError | null {
  if (reportsTokens(args.usage)) {
    return null;
  }
  for (const spelling of args.connection.features.errorSpellings ?? []) {
    const refusal = SPELLED_REFUSALS[spelling];
    if (refusal.on === "reply" && args.reply.startsWith(refusal.prefix)) {
      // The scrub reads the whole reply before the sanitizer bounds it, so a key cut by the bound is still removed.
      const words = scrubbedText(args.reply, args.secrets, REPLY_NOTICE_LIMIT);
      return new ProviderError({
        kind: "invalid",
        retryable: false,
        detail: ownText`${spelling}`,
        message: ownText`${args.label}: ${refusal.message} (the server said: ${words})`,
      });
    }
  }
  return null;
}
