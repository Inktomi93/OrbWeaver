import { other } from "./other.ts";

const KEPT = 2; // the note trails KEPT
const EPSILON = 1;

export const near = (a: number): boolean => a <= EPSILON + KEPT + other;
