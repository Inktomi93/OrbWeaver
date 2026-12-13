import { LIMIT } from "@orb/a/x";

export function parse(value: string): string {
  return value.slice(0, LIMIT);
}
