import { LIMIT } from "./limits.ts";

export function parse(value: string): string {
  return value.slice(0, LIMIT);
}
