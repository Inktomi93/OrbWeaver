import { other } from "./home.ts";
import type { Wire } from "#contract";
import { WIRE } from "#contract";

export const pick = (wire: Wire): boolean => wire === WIRE.openaiCompat && other;
