import { base } from "./base.ts";

const helper = (): number => 1;

export const first = (): number => helper() + base;
export const second = (): number => helper() + base;

export function stays(): number {
  return helper();
}
