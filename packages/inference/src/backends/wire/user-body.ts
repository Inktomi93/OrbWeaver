// The user's own request body on every wire that has one (D311): each `extras` key merges over the body the SDK
// built and wins every collision outside the belt's denylist. No wire filters it against a fixed key list. A wire whose
// SDK models some of the user's keys under its own option names reads those first, and names them in `placed`, so
// they ride once, through the SDK's typed spelling.

import type { ResolvedWarning } from "@orb/contracts/inference";
import { isBeltOwnedBodyKey, WARNING_CODE } from "@orb/contracts/inference";
import { deepMergeRequestBody } from "@orb/kit/custom-parameters";
import type { JsonObject } from "@orb/kit/json";

/** The warning for an `extras` key the wire did not send, with the reason in the message. */
export function customParameterIgnored(key: string, why: string): ResolvedWarning {
  return { code: WARNING_CODE.customParametersIgnored, key, message: `extras key "${key}" ignored: ${why}` };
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
    if (isBeltOwnedBodyKey(key)) {
      warnings.push(customParameterIgnored(key, "the wire owns it"));
    } else if (!placed.includes(key)) {
      admitted[key] = value;
    }
  }
  // The merge is the prototype-pollution defense: a raw spread of user-authored keys is the hole it closes.
  return deepMergeRequestBody(body, admitted);
}
