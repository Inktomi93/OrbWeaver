// The user's own request body on every wire that has one (D311): each `extras` key merges over the body the SDK
// built and wins every collision outside the belt's denylist. No wire filters it against a fixed key list. A wire whose
// SDK models some of the user's keys under its own option names reads those first, and names them in `placed`, so
// they ride once, through the SDK's typed spelling. A name every object already has (`FORBIDDEN_KEYS`) is no request
// field, in `extras` or the row's `includeBody`: it drops at any depth with a warning naming where it sat.

import type { ResolvedWarning } from "@orb/contracts/inference";
import { forbiddenBodyKeyText, isBeltOwnedBodyKey, WARNING_CODE } from "@orb/contracts/inference";
import { deepMergeRequestBody, isForbiddenKey } from "@orb/kit/custom-parameters";
import type { JsonObject } from "@orb/kit/json";

/** The warning for an `extras` key the wire did not send, with the reason in the message. */
export function customParameterIgnored(key: string, why: string): ResolvedWarning {
  return { code: WARNING_CODE.customParametersIgnored, key, message: `extras key "${key}" ignored: ${why}` };
}

const USER_BODY_FIELDS = ["extras", "includeBody"] as const;
type UserBodyField = (typeof USER_BODY_FIELDS)[number];

/** The warning for a key at `path` in the user's `field` that no request field can use. */
function forbiddenKeyIgnored(field: UserBodyField, path: string): ResolvedWarning {
  const key = path.slice(path.lastIndexOf(".") + 1);
  return { code: WARNING_CODE.customParametersIgnored, key: path, message: `${field} key "${path}" ignored: ${forbiddenBodyKeyText(key)}` };
}

/** `body` with the user's `extras` merged over it. A belt-owned key drops loudly; a key in `placed` already rode. */
export function mergeUserBody(
  body: Record<string, unknown>,
  extras: Readonly<JsonObject> | null,
  placed: readonly string[],
  warnings: ResolvedWarning[],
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

/** The row's `includeBody` with every forbidden key dropped at any depth, each told on `warnings`. */
export function admittedIncludeBody(includeBody: Readonly<Record<string, unknown>> | null, warnings: ResolvedWarning[]): Record<string, unknown> | null {
  return includeBody === null ? null : deepMergeRequestBody({}, includeBody, (path) => warnings.push(forbiddenKeyIgnored("includeBody", path)));
}
