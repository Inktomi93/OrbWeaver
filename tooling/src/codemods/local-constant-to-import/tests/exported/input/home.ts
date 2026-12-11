import type { Wire } from "#contract";
import { WIRE } from "#contract";

/** The wire this backend speaks. */
export const LOCAL_WIRE = WIRE.openaiCompat satisfies Wire;

export const label = `${LOCAL_WIRE} chat`;
