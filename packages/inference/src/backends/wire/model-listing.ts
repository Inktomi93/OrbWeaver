// The ONE spelling of a model-list answer (`ModelListing`): a non-empty list is `listed`; an empty list and a
// failed dial are both `listed: false`, each with its own reason, so the pane can tell "the provider has no
// models" from "the provider did not answer". Also the one home of the bare catalog row every non-OpenRouter
// list yields (an id, maybe a display name and a window, nothing else). Shared by every backend's `listModels`
// and the runtime's catalog read.

import type { CredentialHealth } from "@orb/contracts/credentials";
import type { ModelCatalogEntry, ModelListing } from "@orb/contracts/inference";
import { errorMessage } from "@orb/kit/error-message";
import type { DiagnosticRequestCommon, ProviderScrubSet } from "#contract";
import { ProviderError } from "#contract";
import { judgesTheKey } from "../http/error-classify.ts";
import { resolvedScrubSet, sanitizeApiError } from "../http/sanitize.ts";
import { redactSecretsFromText } from "./openai-body.ts";

const NO_MODELS_LISTED = "the provider listed no models";

/** A catalog row from a list that carries only an id (plus, on some wires, a display name, a description, a window, or the
 *  kind a server's native model info states): pricing, modalities and reasoning are unknown, never guessed. */
export function bareCatalogEntry(
  args: Pick<ModelCatalogEntry, "id"> & {
    readonly name?: ModelCatalogEntry["name"] | undefined;
    readonly description?: ModelCatalogEntry["description"];
    readonly contextLength?: ModelCatalogEntry["contextLength"];
    readonly kind?: ModelCatalogEntry["kind"];
  },
): ModelCatalogEntry {
  return {
    id: args.id,
    name: args.name ?? args.id,
    ...(args.description === undefined ? {} : { description: args.description }),
    ...(args.kind === undefined ? {} : { kind: args.kind }),
    contextLength: args.contextLength ?? null,
    promptPrice: null,
    completionPrice: null,
    cacheReadPrice: null,
    cacheWritePrice: null,
    inputModalities: [],
    outputModalities: [],
    supportedParameters: [],
    maxCompletionTokens: null,
    reasoning: null,
  };
}

export function listingOf(models: readonly ModelCatalogEntry[]): ModelListing {
  return models.length > 0 ? { listed: true, models: [...models] } : { listed: false, reason: NO_MODELS_LISTED };
}

/** A failed dial as the text a caller may see. The by-value scrub reads the intact text before
 *  `sanitizeApiError` can cut a secret in half (the order `fetch-json.ts` states), so a reflected key
 *  never reaches the pane. */
export function scrubbedReason(err: unknown, secrets: ProviderScrubSet): string {
  return sanitizeApiError(redactSecretsFromText(errorMessage(err), secrets));
}

/** A failed dial as a listing. A refusal that judges the key ({@link judgesTheKey}, under the row's
 *  `forbiddenIsNotCredentialVerdict`) says so, so the pane states it and offers no retry under the same key. */
export function failedListing(err: unknown, secrets: ProviderScrubSet, forbiddenIsNotCredentialVerdict = false): ModelListing {
  const keyRefused = err instanceof ProviderError && judgesTheKey(err, forbiddenIsNotCredentialVerdict);
  return { listed: false, reason: scrubbedReason(err, secrets), ...(keyRefused ? { keyRefused } : {}) };
}

const PROGRAMMING_ERRORS = [TypeError, RangeError, ReferenceError, SyntaxError];

/** The error at the end of the `cause` chain: what the transport, or our own code, actually raised. */
function rootCauseOf(error: unknown): unknown {
  let current = error;
  while (current instanceof Error && current.cause !== undefined) {
    current = current.cause;
  }
  return current;
}

/**
 * A request our own code broke is no evidence about the server. The transport raises its refusals as system errors
 * that carry a code (`ECONNREFUSED`), also beneath undici's `TypeError: fetch failed`; a programming error at the end
 * of the chain carries none.
 */
function brokenBeforeTheWire(error: unknown): boolean {
  const root = rootCauseOf(error);
  if (!(root instanceof Error)) {
    return false;
  }
  return PROGRAMMING_ERRORS.some((kind) => root instanceof kind) && !("code" in root && typeof root.code === "string");
}

/** Credential health by one authenticated read, the one key check every wire's probe runs. Success → `ok`; a refusal
 *  that judges the key ({@link judgesTheKey}, the rule a chat turn strikes by) → `revoked`; a failure of our own request
 *  → `unchecked`; anything else → `unreachable`, carrying the status when the server answered. The verdict is the typed
 *  failure, never the error's prose: a 5xx body may quote another request's invalid key. */
export async function credentialHealthOfList(req: DiagnosticRequestCommon, read: () => Promise<unknown>, now: () => number): Promise<CredentialHealth> {
  const checkedAt = now();
  const { connection } = req;
  try {
    await read();
    return { status: "ok", checkedAt };
  } catch (err) {
    const reason = scrubbedReason(err, resolvedScrubSet(connection));
    if (err instanceof ProviderError && judgesTheKey(err, connection.features.forbiddenIsNotCredentialVerdict === true)) {
      return { status: "revoked", checkedAt, reason };
    }
    if (brokenBeforeTheWire(err)) {
      return { status: "unchecked", checkedAt, reason };
    }
    // A status means the server answered: up, but this request failed (a wrong path is a 404, not a dead box).
    const httpStatus = err instanceof ProviderError ? err.apiErrorStatus : undefined;
    return httpStatus === undefined ? { status: "unreachable", checkedAt, reason } : { status: "unreachable", checkedAt, reason, httpStatus };
  }
}
