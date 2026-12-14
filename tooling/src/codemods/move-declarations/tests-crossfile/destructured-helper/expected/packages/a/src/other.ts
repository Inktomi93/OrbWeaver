import { left } from "./engine.ts";

const pair = [1, 2] as const;
const [first, second] = pair;

export const moved = (): number => first + left;
export const alsoMoved = (): number => second;
