// The chat `settings_adjusted` warning a resolver's warning becomes. The server raises it on the bus and the preset readout
// voices the same warning through the same notice copy, so the two read one mapping rather than each spelling the fields.

import type { ResolvedWarning } from "../inference/warnings.ts";
import type { ChatSettingsAdjustedWarning } from "./bus.ts";

/** The warning's detail fields ride straight through: the resolver is the only layer that knows them, and re-deriving them
 *  elsewhere would invent a fact. `undefined` is the honest absent (optional on both sides). */
export function settingsAdjustedOf(adjustment: ChatSettingsAdjustedWarning["adjustment"], warning: ResolvedWarning): ChatSettingsAdjustedWarning {
  return {
    adjustment,
    appliedEffort: warning.appliedEffort,
    appliedBudget: warning.appliedBudget,
    appliedWindow: warning.appliedWindow,
    askedWindow: warning.askedWindow,
    appliedValue: typeof warning.value === "number" ? warning.value : undefined,
    code: "settings_adjusted",
    knob: warning.knob,
    droppedCount: warning.partial?.dropped,
    sentCount: warning.partial?.sent,
    cause: warning.cause,
    wordListId: warning.wordListId,
    prefillHome: warning.prefillHome,
    autoApi: warning.autoApi,
    keptKnob: warning.keptKnob,
  };
}
