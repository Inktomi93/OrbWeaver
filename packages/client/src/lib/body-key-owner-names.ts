// The words a connection editor and a preset slider say when a knob's sent-as name is refused before the save: a name no
// request field can be (`bodyKeyNameIssue`), or a body key another owner holds (`samplerKeyOwner`), so both editors say
// what the write seam would refuse, one way. Pure and barrel-free.

import { ADJUSTED_KNOB_NAMES } from "@orb/contracts/chat";
import type { BodyKeyOwner, DeclaredCapability, SamplerKnob } from "@orb/contracts/inference";
import { bodyKeyNameIssue, samplerKeyOwner } from "@orb/contracts/inference";

function ownerWords(owner: BodyKeyOwner): string {
  switch (owner.kind) {
    case "wire":
      return "a field the app always writes";
    case "planner":
      return "a field the app computes from the preset and the turn";
    case "knob":
      return `the ${ADJUSTED_KNOB_NAMES[owner.knob].label} control's field`;
    case "param":
      return "a server parameter this connection declares";
    default:
      return owner satisfies never;
  }
}

export function sentAsTakenText(key: string, owner: BodyKeyOwner): string {
  return `"${key}" is ${ownerWords(owner)}, so this sampler cannot be sent under it.`;
}

/** Why `knob` cannot be sent as `key` on the connection `declared` describes, or `undefined` when it can. */
export function sentAsRefusalText(knob: SamplerKnob, key: string, declared: DeclaredCapability | null | undefined): string | undefined {
  const issue = bodyKeyNameIssue(key);
  if (issue !== undefined) {
    return issue;
  }
  const owner = samplerKeyOwner(knob, key, declared);
  return owner === undefined ? undefined : sentAsTakenText(key, owner);
}
