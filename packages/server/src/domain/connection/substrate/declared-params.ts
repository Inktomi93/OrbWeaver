// The write-seam refusals for the body keys a connection's declaration names. A declared server parameter and a knob's
// sent-as name or extra spelling each claim a request body key, and none may take one another owner holds
// (`paramKeyOwner`, `samplerKeyOwner`): a knob's key would give it a second control, and a key the planner or the wire
// writes would override what they compute. None may be a name every object already has (`FORBIDDEN_KEYS`), which the
// request merge drops without a word, and a sent-as name is one bounded name, as a parameter's key is
// (`bodyKeyNameIssue`). The refusal names the owner, so the editor can point at it.
//
// Only a connection on the user's own server (`auth: endpoint`) declares parameters: a hosted row's server is the vendor's.
//
// A service caller hands the declaration over unparsed, so the shape rules run here as well as at the wire's parse.

import { ADJUSTED_KNOB_NAMES } from "@orb/contracts/chat";
import type { BodyKeyOwner, DeclaredCapability, ProviderDef, SamplerKnob } from "@orb/contracts/inference";
import {
  bodyKeyNameIssue,
  CONNECTION_OP_CODES,
  declaredCapabilityWriteSchema,
  MAX_PARAM_KEY_LENGTH,
  SAMPLER_KNOBS,
  samplerKeyOwner,
} from "@orb/contracts/inference";
import { DomainOperationError } from "@orb/kit/errors";
import { paramKeyOwner } from "./modelled-knobs.ts";
import { hostedServerParamsText } from "./override.ts";

/** How a refusal names each owner but a knob, which it names by the knob's own label. */
const OWNER_TEXT: Readonly<Record<Exclude<BodyKeyOwner["kind"], "knob">, string>> = {
  wire: "a request field the app owns",
  planner: "a request field the app computes from the preset and the turn",
  param: "a server parameter this connection declares",
};

function ownerText(owner: BodyKeyOwner): string {
  return owner.kind === "knob" ? `the ${ADJUSTED_KNOB_NAMES[owner.knob].label} control the preset already has` : OWNER_TEXT[owner.kind];
}

export function requireDeclaredParams(provider: Pick<ProviderDef, "auth" | "label">, declared: DeclaredCapability | null | undefined): void {
  const shape = declaredCapabilityWriteSchema.shape.params.safeParse(declared?.params);
  if (!shape.success) {
    throw new DomainOperationError(CONNECTION_OP_CODES.declaredParamRefused, shape.error.issues.map((issue) => issue.message).join("; "));
  }
  if (shape.data !== undefined && shape.data.length > 0 && provider.auth !== "endpoint") {
    throw new DomainOperationError(CONNECTION_OP_CODES.declaredParamRefused, hostedServerParamsText(provider.label));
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

function requireSamplerKey(knob: SamplerKnob, key: string, declared: DeclaredCapability | null | undefined): void {
  const label = ADJUSTED_KNOB_NAMES[knob].label;
  const issue = bodyKeyNameIssue(key);
  if (issue !== undefined) {
    // The refusal quotes the name only up to the bound, so an unbounded name never rides back in the message.
    const shown = key.length > MAX_PARAM_KEY_LENGTH ? `${key.slice(0, MAX_PARAM_KEY_LENGTH)}…` : key;
    throw new DomainOperationError(CONNECTION_OP_CODES.samplerKeyRefused, `${label} cannot be sent as "${shown}": ${issue}.`, { knob, key });
  }
  const owner = samplerKeyOwner(knob, key, declared);
  if (owner !== undefined) {
    throw new DomainOperationError(CONNECTION_OP_CODES.samplerKeyRefused, `${label} cannot be sent as "${key}": that is ${ownerText(owner)}.`, {
      knob,
      key,
      owner: owner.kind,
      ...(owner.kind === "knob" ? { ownerKnob: owner.knob } : {}),
    });
  }
}

/** Each key a route sends a knob under, its own and its extra spellings, is one no other owner holds. */
export function requireSamplerKeys(declared: DeclaredCapability | null | undefined): void {
  for (const { features } of declared?.routes ?? []) {
    for (const knob of SAMPLER_KNOBS) {
      const own = features?.samplerKeys?.[knob];
      for (const key of [...(own === undefined ? [] : [own]), ...(features?.samplerAliases?.[knob] ?? [])]) {
        requireSamplerKey(knob, key, declared);
      }
    }
  }
}
