import { a } from "./other.ts";
import { b } from "./dep.ts";

export const useAB = (): number => a + b;
