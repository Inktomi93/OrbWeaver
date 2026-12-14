// The ONE spelling of a model-list answer (`ScrubbedListing`): a non-empty list is `listed`; an empty list and a
// failed dial are both `listed: false`, each with its own reason, so the pane can tell "the provider has no
// models" from "the provider did not answer". Also the one home of the bare catalog row every non-OpenRouter
// list yields (an id, maybe a display name and a window, nothing else). Shared by every backend's `listModels`
// and the runtime's catalog read.

import type { ModelCatalogEntry, ModelKind, RouteKey } from "@orb/contracts/inference";
import { keyNeedOf } from "@orb/contracts/inference";
import { causeChain, errorMessage } from "@orb/kit/error-message";
import type { ModelId } from "@orb/kit/ids";
import type { ZodType } from "zod";
import { z } from "zod";
import { judgesTheKey, resolvedScrubSet, scrubbedText } from "#backends/http";
import { curatedUnlisted } from "#capability";
import type { DiagnosticRequestCommon, ModelsDial, ProviderScrubSet, ScrubbedHealth, ScrubbedListing, ScrubbedText } from "#contract";
import { ownText, ProviderError } from "#contract";
import type { RouteScope } from "#src/contract/identity.ts";
import { reportUnlisted } from "./list-rows.ts";

const NO_MODELS_LISTED = "the provider listed no models";
const NO_KEY_TO_CHECK = "the connection holds no key to check";

/** A catalog row whose id a list stated and its reader parsed. */
export type ListedCatalogEntry = ModelCatalogEntry & { readonly id: ModelId };

/** A catalog row from a list that carries only an id (plus, on some wires, a display name, a description, a window, or the
 *  kind a server's native model info states): pricing, modalities and reasoning are unknown, never guessed. */
export function bareCatalogEntry(args: {
  readonly id: ModelId;
  readonly name?: ModelCatalogEntry["name"] | undefined;
  readonly description?: ModelCatalogEntry["description"];
  readonly contextLength?: ModelCatalogEntry["contextLength"];
  readonly kind?: ModelCatalogEntry["kind"];
}): ListedCatalogEntry {
  return {
    id: args.id,
    name: args.name ?? args.id,
    ...(args.description === undefined ? {} : { description: args.description }),
    ...(args.kind === undefined ? {} : { kind: args.kind }),
    contextLength: args.contextLength ?? null,
    inputModalities: [],
    outputModalities: [],
    supportedParameters: [],
    maxCompletionTokens: null,
    reasoning: null,
  };
}

/** Where one list was read: the route its models' curated rows match, the label its warn line names, and that line. */
export interface ListingDoor extends Pick<ModelsDial, "label" | "warn" | "secrets"> {
  readonly route: RouteKey | RouteScope;
}

/** A list as the picker reads it, the one door every list passes. A list that names one id twice keeps its first row,
 *  because the picker keys its rows by id and a model has one row. A model a curated row marks unlisted for this route
 *  is left off and named on the warn line. `missingKinds` names the kinds a catalog that lists them apart answered
 *  without. */
export function listingOf(models: readonly ModelCatalogEntry[], door: ListingDoor, missingKinds: readonly ModelKind[] = []): ScrubbedListing {
  const byId = new Map<string, ModelCatalogEntry>();
  const unlisted: string[] = [];
  for (const model of models) {
    const off = curatedUnlisted({ model: model.id, route: door.route });
    if (off !== undefined) {
      unlisted.push(`${model.id}: ${off.reason} (${off.cite})`);
    } else {
      byId.getOrInsert(model.id, model);
    }
  }
  reportUnlisted(door, door.label, models.length, unlisted);
  if (byId.size === 0) {
    return { listed: false, reason: ownText`${NO_MODELS_LISTED}` };
  }
  return { listed: true, models: [...byId.values()], ...(missingKinds.length === 0 ? {} : { missingKinds: [...missingKinds] }) };
}

/** A model list's envelope read through `schema`. An answer of another shape is a refusal in one plain sentence; the
 *  schema's own issues ride `detail` for the log, never the reason a user reads. */
export function listEnvelopeOf<T>(schema: ZodType<T>, json: unknown, label: ScrubbedText, secrets: ProviderScrubSet): T {
  const parsed = schema.safeParse(json);
  if (parsed.success) {
    return parsed.data;
  }
  throw new ProviderError({
    kind: "invalid",
    retryable: false,
    message: ownText`${label}: the server's answer is not a model list`,
    // The issues quote the server's own keys, so they are scrubbed; the parse error itself is no cause, because a log
    // serializer prints its message, which holds the same keys unscrubbed.
    detail: scrubbedText(z.prettifyError(parsed.error), secrets),
  });
}

/** A failed dial as the text a caller may see. The by-value scrub reads the intact text before
 *  `sanitizeApiError` can cut a secret in half (the order `fetch-json.ts` states), so a reflected key
 *  never reaches the pane. */
export function scrubbedReason(err: unknown, secrets: ProviderScrubSet): ScrubbedText {
  return scrubbedText(errorMessage(err), secrets);
}

/** A failed dial as a listing. A refusal that judges the key ({@link judgesTheKey}, under the row's
 *  `forbiddenIsNotCredentialVerdict`) says so, so the pane states it and offers no retry under the same key. */
export function failedListing(err: unknown, secrets: ProviderScrubSet, forbiddenIsNotCredentialVerdict = false): ScrubbedListing {
  const keyRefused = err instanceof ProviderError && judgesTheKey(err, forbiddenIsNotCredentialVerdict);
  return { listed: false, reason: scrubbedReason(err, secrets), ...(keyRefused ? { keyRefused } : {}) };
}

const PROGRAMMING_ERRORS = [TypeError, RangeError, ReferenceError, SyntaxError];

// The error at the end of the `cause` chain: what the transport, or our own code, actually raised.
function rootCauseOf(error: unknown): unknown {
  let root = error;
  for (const link of causeChain(error)) {
    root = link;
    if (!(link instanceof Error)) {
      break;
    }
  }
  return root;
}

// A request our own code broke is no evidence about the server. The transport raises its refusals as system errors
// that carry a code (`ECONNREFUSED`), also beneath undici's `TypeError: fetch failed`; a programming error at the end
// of the chain carries none.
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
 *  failure, never the error's prose: a 5xx body may quote another request's invalid key. A hosted row that requires a
 *  key and holds none has no key to judge, so it is `unchecked` and nothing is dialed; a user's own server, whose key is
 *  optional, is dialed keyless, so a dead engine still reads `unreachable`. */
export async function credentialHealthOfList(req: DiagnosticRequestCommon, read: () => Promise<unknown>, now: () => number): Promise<ScrubbedHealth> {
  const checkedAt = now();
  const { connection } = req;
  const keyless = connection.credential.secret === null || connection.credential.secret === "";
  if (keyless && keyNeedOf(connection.provider) === "required") {
    return { status: "unchecked", checkedAt, reason: ownText`${NO_KEY_TO_CHECK}` };
  }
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
