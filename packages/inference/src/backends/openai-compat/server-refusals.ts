// The refusals every generating api on this wire (chat-completions and responses) raises the same way, read from the
// server's row: own-server features a metered service ignores, and the error spellings the server states
// (`features.errorSpellings`) re-voiced as the fix they need. A server that states no spelling has its errors read
// by the shared classifier only, so one server's error prose never names another server's fix.

import type { ErrorSpelling, ResolvedWarning } from "@orb/contracts/inference";
import { errorMessage } from "@orb/kit/error-message";
import type { Resolved } from "#contract";
import { ProviderError } from "#contract";
import { extractHttpErrorDiagnostic } from "../http/error-classify.ts";
import { NO_PROVIDER_SECRETS } from "../http/sanitize.ts";

/** The server's own text for a refusal this file re-voices, so a reader can still see what it said. */
const SERVER_DETAIL_LIMIT = 200;

interface SpelledRefusal {
  /** The server's words for this refusal. */
  readonly words: RegExp;
  /** The fix, in the reader's words. */
  readonly message: string;
  /** Whether the turn could have drawn it: the jinja refusal answers only a turn that carries tools. */
  readonly applies: (turn: { readonly carriesTools: boolean }) => boolean;
}

const SPELLED_REFUSALS: Readonly<Record<ErrorSpelling, SpelledRefusal>> = {
  // llama.cpp refuses `tools[]` under `--no-jinja` while its `/props` still reports the template's tool support, so
  // the reader cannot see it coming; the 400 is the first signal and it must read as the fix.
  "llama-cpp-jinja": {
    words: /requires --jinja flag/iu,
    message:
      "this llama.cpp server runs without --jinja, so tool calls are off; start it with --jinja, or under Advanced press Override on tool calls and choose no",
    applies: ({ carriesTools }) => carriesTools,
  },
  // The words the common templates raise with (Qwen's "System message must be at the beginning.", Llama and Mistral's
  // "roles must alternate"). llama.cpp, vLLM and Ollama render the template server-side and hand the exception back.
  // The fix names the preset control that decides where a system row may sit (Prompt tab, Message handling).
  "chat-template-roles": {
    words: /system message must be at the beginning|roles must alternate|unexpected message role|system role (?:is )?not supported/iu,
    message:
      "the model's chat template refused this conversation's message roles; in the preset's Prompt tab, set Message handling › Adjacent-role merging to a stricter level",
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
  readonly label: string;
  readonly carriesTools: boolean;
}

/** The first refusal the server's stated spellings recognize in this error, as the fix it needs: not retryable (the
 *  same turn fails the same way), with the matched words quoted. `null` when none matches. */
export function spelledServerRefusal(args: SpelledRefusalArgs): ProviderError | null {
  const text = upstreamText(args.error);
  for (const spelling of args.connection.features.errorSpellings ?? []) {
    const refusal = SPELLED_REFUSALS[spelling];
    const match = refusal.applies({ carriesTools: args.carriesTools }) ? refusal.words.exec(text) : null;
    if (match !== null) {
      return new ProviderError({
        kind: "invalid",
        retryable: false,
        message: `${args.label}: ${refusal.message} (the server said: ${match[0].slice(0, SERVER_DETAIL_LIMIT)})`,
        ...(args.classified.apiErrorStatus !== undefined ? { apiErrorStatus: args.classified.apiErrorStatus } : {}),
        cause: args.classified,
      });
    }
  }
  return null;
}

/** The own-server features the resolve refused on a metered service, as the turn's warning. */
export function ownServerRefusals(connection: Pick<Resolved, "refusedOwnServerFeatures" | "providerId">): readonly ResolvedWarning[] {
  const refused = connection.refusedOwnServerFeatures;
  return refused === undefined
    ? []
    : [
        {
          code: "own_server_features_ignored",
          message: `${refused.join(", ")} ignored: ${connection.providerId} is a metered service, and these drive the user's own server`,
          features: refused,
        },
      ];
}
