// The doors to a preset's editor views. Params is where the Capability card says what the connected model honors: the
// warning notice and the composer's failure line both open it, and a door that names a setting asks the view to land on
// its knob. Prompt is where each section's placement is set and a tail prefill is marked on its row.

import type { PresetId } from "@orb/kit/ids";
import type { PresetKnobTarget } from "#state";
import { requestPresetKnob, selectPreset, setActiveSection, setPresetEditorView } from "#state";

// Each view is named by its id in the preset editor's view tuple.
const PARAMS_VIEW = "params";
const PROMPT_VIEW = "prompt";

export function openPresetParams(presetId: PresetId, knob?: PresetKnobTarget): void {
  selectPreset(presetId);
  setPresetEditorView(PARAMS_VIEW);
  if (knob !== undefined) {
    requestPresetKnob(knob);
  }
  setActiveSection("presets");
}

export function openPresetPrompt(presetId: PresetId): void {
  selectPreset(presetId);
  setPresetEditorView(PROMPT_VIEW);
  setActiveSection("presets");
}
