import { LOCAL_WIRE, other } from "./home.ts";
import type { Wire } from "#contract";

export const pick = (wire: Wire): boolean => wire === LOCAL_WIRE && other;
