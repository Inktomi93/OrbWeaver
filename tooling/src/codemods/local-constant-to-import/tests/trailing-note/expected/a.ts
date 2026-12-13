import { other } from "./other.ts";
import { LAYOUT_SUBPIXEL_PX } from "@orb/testkit/browser/spec";

const KEPT = 2; // the note trails KEPT

export const near = (a: number): boolean => a <= LAYOUT_SUBPIXEL_PX + KEPT + other;
