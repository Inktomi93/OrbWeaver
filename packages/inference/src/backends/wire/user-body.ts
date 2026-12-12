// The user's own request body on every wire that has one (D311): each `extras` key merges over the body the SDK
// built and wins every collision outside the belt's denylist, and the row's `includeBody`/`excludeBody` pair has the
// final word. No wire filters it against a fixed key list. A wire whose
// SDK models some of the user's keys under its own option names reads those first, and names them in `placed`, so
// they ride once, through the SDK's typed spelling. A name every object already has (`FORBIDDEN_KEYS`) is no request
// field, in `extras` or the row's `includeBody`: it drops at any depth with a warning naming where it sat.

import { forbiddenBodyKeyText, isBeltOwnedBodyKey, WARNING_CODE } from "@orb/contracts/inference";
import { deepMergeRequestBody, isForbiddenKey } from "@orb/kit/custom-parameters";
import type { JsonObject } from "@orb/kit/json";
import { NO_PROVIDER_SECRETS, quotedText } from "#backends/http";
import type { ScrubbedWarning } from "#contract";
import type { ConnectionTransport } from "#src/contract/resolved.ts";

/** The warning for an `extras` key the wire did not send, with the reason in the message. */
export function customParameterIgnored(key: string, why: string): ScrubbedWarning {
  return {
    code: WARNING_CODE.customParametersIgnored,
    key: quotedText(key, NO_PROVIDER_SECRETS),
    message: quotedText(`extras key "${key}" ignored: ${why}`, NO_PROVIDER_SECRETS),
  };
}

const USER_BODY_FIELDS = ["extras", "includeBody"] as const;
type UserBodyField = (typeof USER_BODY_FIELDS)[number];

// The warning for a key at `path` in the user's `field` that no request field can use.
function forbiddenKeyIgnored(field: UserBodyField, path: string): ScrubbedWarning {
  const key = path.slice(path.lastIndexOf(".") + 1);
  return {
    code: WARNING_CODE.customParametersIgnored,
    key: quotedText(path, NO_PROVIDER_SECRETS),
    message: quotedText(`${field} key "${path}" ignored: ${forbiddenBodyKeyText(key)}`, NO_PROVIDER_SECRETS),
  };
}

// `body` with the user's `extras` merged over it. A belt-owned key drops loudly; a key in `placed` already rode.
function mergeUserBody(
  body: Record<string, unknown>,
  extras: Readonly<JsonObject> | null,
  placed: readonly string[],
  warnings: ScrubbedWarning[],
): Record<string, unknown> {
  if (extras === null) {
    return body;
  }
  const admitted: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(extras)) {
    // Before the assignment: `admitted["__proto__"] = value` would re-parent `admitted`, and the merge would read a
    // belt-owned field through it.
    if (isForbiddenKey(key)) {
      warnings.push(forbiddenKeyIgnored("extras", key));
    } else if (isBeltOwnedBodyKey(key)) {
      warnings.push(customParameterIgnored(key, "the wire owns it"));
    } else if (!placed.includes(key)) {
      admitted[key] = value;
    }
  }
  // The merge is the prototype-pollution defense: a raw spread of user-authored keys is the hole it closes.
  return deepMergeRequestBody(body, admitted, (path) => warnings.push(forbiddenKeyIgnored("extras", path)));
}

// The row's `includeBody` with every forbidden key dropped at any depth, each told on `warnings`.
function admittedIncludeBody(includeBody: Readonly<Record<string, unknown>> | null, warnings: ScrubbedWarning[]): Record<string, unknown> | null {
  return includeBody === null ? null : deepMergeRequestBody({}, includeBody, (path) => warnings.push(forbiddenKeyIgnored("includeBody", path)));
}

// The row's per-endpoint body transforms: `includeBody` merges over the base (the row wins), then the `excludeBody` keys
// leave, last, so a row can remove a field the endpoint rejects even where `includeBody` re-added it. Shallow by design.
function applyIncludeExclude(
  base: Readonly<Record<string, unknown>>,
  includeBody: Readonly<Record<string, unknown>> | null,
  excludeBody: readonly string[] | null,
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...base, ...includeBody };
  if (excludeBody === null || excludeBody.length === 0) {
    return merged;
  }
  const exclude = new Set(excludeBody);
  return Object.fromEntries(Object.entries(merged).filter(([key]) => !exclude.has(key)));
}

/** The user's whole say over the body a wire built, on every wire: the admitted `extras` merged over it, then the row's
 *  `includeBody` and `excludeBody` as the endpoint's final word. `placed` names the `extras` keys the wire already sent
 *  through its SDK's typed spelling. */
export function userBodyOf(
  body: Record<string, unknown>,
  user: { readonly extras: Readonly<JsonObject> | null; readonly transport: Pick<ConnectionTransport, "includeBody" | "excludeBody"> | null | undefined },
  placed: readonly string[],
  warnings: ScrubbedWarning[],
): Record<string, unknown> {
  return applyIncludeExclude(
    mergeUserBody(body, user.extras, placed, warnings),
    admittedIncludeBody(user.transport?.includeBody ?? null, warnings),
    user.transport?.excludeBody ?? null,
  );
}
