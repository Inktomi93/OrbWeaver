import { other, dep } from "./engine.ts";

export const moved = (): number => dep() + 1;

export const total = (): number => moved() + other;
