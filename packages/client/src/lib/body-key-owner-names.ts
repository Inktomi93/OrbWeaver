// The words a connection editor and a preset slider say when a knob's sent-as name is a body key another owner holds
// (`samplerKeyOwner`), so both name the owner one way. Pure and barrel-free.

import { ADJUSTED_KNOB_NAMES } from "@orb/contracts/chat";
import type { BodyKeyOwner } from "@orb/contracts/inference";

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
