// The wire child's held modes and the stderr mark it writes once it holds, shared with the cases that abort it.
// Zero imports: the child spawns from this file's constants without loading a harness.

/** Each mode leaves one probe in flight: the catalog answer or the verify turn. */
export const SDK_WIRE_HOLDS = { catalog: "hold-catalog", turn: "hold-turn" } as const;
export type SdkWireHold = (typeof SDK_WIRE_HOLDS)[keyof typeof SDK_WIRE_HOLDS];

/** The id of the model row a `mixed-models` listing leaves unreadable: the warn line that skips it names it. */
export const MIXED_BAD_MODEL = "sdk-unreadable-model";

/** The stderr line that opens with this mark names the mode the child now holds in. */
export const SDK_WIRE_HOLD_MARK = "orb-sdk-wire-hold:";
