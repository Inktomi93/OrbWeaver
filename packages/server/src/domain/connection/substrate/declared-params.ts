// The write-seam refusal for a connection's declared server parameters. A parameter is a request field the app does not
// model, so one whose body key is a spelling of a knob the preset already draws would be a second control for that knob,
// and one the wire owns would never reach the request. The refusal names the knob, so the editor can offer it instead.
//
// A service caller hands the declaration over unparsed, so the shape rules run here as well as at the wire's parse.

import { ADJUSTED_KNOB_NAMES } from "@orb/contracts/chat";
import type { DeclaredCapability } from "@orb/contracts/inference";
import { CONNECTION_OP_CODES, declaredCapabilitySchema, isBeltOwnedBodyKey, modelledKnobOf } from "@orb/contracts/inference";
import { DomainOperationError } from "@orb/kit/errors";

export function requireDeclaredParams(declared: DeclaredCapability | null | undefined): void {
  const shape = declaredCapabilitySchema.shape.params.safeParse(declared?.params);
  if (!shape.success) {
    throw new DomainOperationError(CONNECTION_OP_CODES.declaredParamRefused, shape.error.issues.map((issue) => issue.message).join("; "));
  }
  for (const param of shape.data ?? []) {
    const knob = modelledKnobOf(param.key);
    if (knob !== undefined) {
      throw new DomainOperationError(
        CONNECTION_OP_CODES.declaredParamRefused,
        `"${param.key}" is the ${ADJUSTED_KNOB_NAMES[knob].label} control the preset already has: set it there, not as a server parameter.`,
        { key: param.key, knob },
      );
    }
    if (isBeltOwnedBodyKey(param.key)) {
      throw new DomainOperationError(
        CONNECTION_OP_CODES.declaredParamRefused,
        `"${param.key}" is a request field the app owns and a parameter cannot set it.`,
        {
          key: param.key,
        },
      );
    }
  }
}
