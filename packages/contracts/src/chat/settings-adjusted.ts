// The chat `settings_adjusted` warning a resolver's warning becomes. The server raises it on the bus and the preset readout
// voices the same warning through the same notice copy, so the two read one mapping rather than each spelling the fields.

import type { ResolvedWarning, WarningDetail } from "../inference/warnings.ts";
import type { ChatSettingsAdjustedWarning } from "./bus.ts";

type DetailLift = (warning: ResolvedWarning) => Partial<ChatSettingsAdjustedWarning>;

/** What the room's warning takes from each detail a resolver warning can carry: the fields it lifts, or `null` for a
 *  detail the room names another way or keeps off the bus. A detail added to the resolver's warning fails `tsc` here
 *  until it is ruled. `undefined` is the honest absent (optional on both sides). */
const DETAIL_LIFT = {
  knob: (warning) => ({ knob: warning.knob }),
  appliedBudget: (warning) => ({ appliedBudget: warning.appliedBudget }),
  appliedEffort: (warning) => ({ appliedEffort: warning.appliedEffort }),
  appliedWindow: (warning) => ({ appliedWindow: warning.appliedWindow }),
  askedWindow: (warning) => ({ askedWindow: warning.askedWindow }),
  value: (warning) => ({ appliedValue: typeof warning.value === "number" ? warning.value : undefined }),
  partial: (warning) => ({ droppedCount: warning.partial?.dropped, sentCount: warning.partial?.sent }),
  cause: (warning) => ({ cause: warning.cause }),
  wordListId: (warning) => ({ wordListId: warning.wordListId }),
  prefillHome: (warning) => ({ prefillHome: warning.prefillHome }),
  autoApi: (warning) => ({ autoApi: warning.autoApi }),
  keptKnob: (warning) => ({ keptKnob: warning.keptKnob }),
  // Free text and wire names stay off the bus; the own-server and image arms carry their features as their own codes.
  key: null,
  route: null,
  field: null,
  leaf: null,
  features: null,
} as const satisfies { readonly [Detail in WarningDetail]: DetailLift | null };

/** The warning's detail fields ride straight through: the resolver is the only layer that knows them, and re-deriving them
 *  elsewhere would invent a fact. */
export function settingsAdjustedOf(adjustment: ChatSettingsAdjustedWarning["adjustment"], warning: ResolvedWarning): ChatSettingsAdjustedWarning {
  const lifts: readonly (DetailLift | null)[] = Object.values(DETAIL_LIFT);
  const adjusted: ChatSettingsAdjustedWarning = { code: "settings_adjusted", adjustment };
  for (const lift of lifts) {
    Object.assign(adjusted, lift?.(warning));
  }
  return adjusted;
}
