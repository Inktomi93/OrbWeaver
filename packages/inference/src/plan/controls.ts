import type { CapabilityKnob, ControlCarrier } from "@orb/contracts/preset";
import { isSamplerKnob, PRESET_CONTROLS, REASONING_SWITCH } from "@orb/contracts/preset";

/** What carries this control on a route: a sampler rides the sampling axis, the Reasoning switch the reasoning axis, and
 *  every other model control names its own carrier in the registry. */
export function carrierOf(knob: CapabilityKnob): ControlCarrier {
  if (knob === REASONING_SWITCH) {
    return "reasoning";
  }
  if (isSamplerKnob(knob)) {
    return "sampling";
  }
  return PRESET_CONTROLS[knob].carriedBy;
}
