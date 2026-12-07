// The write-seam refusals for the body keys a connection's declaration names. A declared server parameter and a knob's
// sent-as name each claim a request body key, and neither may take one another owner holds (`paramKeyOwner`,
// `samplerKeyOwner`): a knob's key would give it a second control, and a key the planner or the wire writes would
// override what they compute. The refusal names the owner, so the editor can point at it.
//
// A service caller hands the declaration over unparsed, so the shape rules run here as well as at the wire's parse.

import { ADJUSTED_KNOB_NAMES } from "@orb/contracts/chat";
import type { BodyKeyOwner, DeclaredCapability } from "@orb/contracts/inference";
import { CONNECTION_OP_CODES, declaredCapabilitySchema, paramKeyOwner, SAMPLER_KNOBS, samplerKeyOwner } from "@orb/contracts/inference";
import { DomainOperationError } from "@orb/kit/errors";

function ownerText(owner: BodyKeyOwner): string {
  switch (owner.kind) {
    case "wire":
      return "a request field the app owns";
    case "planner":
      return "a request field the app computes from the preset and the turn";
    case "knob":
      return `the ${ADJUSTED_KNOB_NAMES[owner.knob].label} control the preset already has`;
    case "param":
      return "a server parameter this connection declares";
    default:
      return owner satisfies never;
  }
}

export function requireDeclaredParams(declared: DeclaredCapability | null | undefined): void {
  const shape = declaredCapabilitySchema.shape.params.safeParse(declared?.params);
  if (!shape.success) {
    throw new DomainOperationError(CONNECTION_OP_CODES.declaredParamRefused, shape.error.issues.map((issue) => issue.message).join("; "));
  }
  for (const param of shape.data ?? []) {
    const owner = paramKeyOwner(param.key, declared);
    if (owner !== undefined) {
      const knob = owner.kind === "knob" ? { knob: owner.knob } : {};
      throw new DomainOperationError(CONNECTION_OP_CODES.declaredParamRefused, `"${param.key}" is ${ownerText(owner)}: a server parameter cannot set it.`, {
        key: param.key,
        owner: owner.kind,
        ...knob,
      });
    }
  }
}

/** Each knob a route renames is sent under a key no other owner holds. */
export function requireSamplerKeys(declared: DeclaredCapability | null | undefined): void {
  for (const { features } of declared?.routes ?? []) {
    for (const knob of SAMPLER_KNOBS) {
      const key = features?.samplerKeys?.[knob];
      const owner = key === undefined ? undefined : samplerKeyOwner(knob, key, declared);
      if (key !== undefined && owner !== undefined) {
        throw new DomainOperationError(
          CONNECTION_OP_CODES.samplerKeyRefused,
          `${ADJUSTED_KNOB_NAMES[knob].label} cannot be sent as "${key}": that is ${ownerText(owner)}.`,
          { knob, key, owner: owner.kind, ...(owner.kind === "knob" ? { ownerKnob: owner.knob } : {}) },
        );
      }
    }
  }
}
