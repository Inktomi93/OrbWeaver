import { a, b } from "./dep.ts";

export const useAB = (): number => a + b;

export const stays = 3;

export { a } from "./dep.ts";
