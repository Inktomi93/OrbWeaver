// A door's request to land on one knob of the Params view (`state/preset-knob-request-store.ts`): the knob that matches
// takes the request once, scrolls its control into view and takes focus, then clears it. The one landing for every knob
// a door can name.

import type { RefObject } from "react";
import { useEffect } from "react";
import type { PresetKnobTarget } from "#state";
import { clearPresetKnobRequest, useRequestedPresetKnob } from "#state";

/** Lands the requested knob on `control` when the request names `knob`; a knob that names none never takes one. */
export function useKnobLanding(knob: PresetKnobTarget | undefined, control: RefObject<HTMLInputElement | null>): void {
  const requestedKnob = useRequestedPresetKnob();
  const requested = knob !== undefined && requestedKnob === knob;
  useEffect(() => {
    if (!requested) {
      return;
    }
    // The editor takes focus for itself on mount, after its children's effects have run, so the landing waits for that to end.
    queueMicrotask(() => {
      control.current?.scrollIntoView({ block: "center" });
      control.current?.focus({ preventScroll: true });
      clearPresetKnobRequest();
    });
  }, [requested, control]);
}
