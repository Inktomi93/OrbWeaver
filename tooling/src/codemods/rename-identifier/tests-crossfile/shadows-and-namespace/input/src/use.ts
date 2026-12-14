import * as ids from "./ids.ts";
import { castId } from "./ids.ts";

export function mixed(raw: string): string {
  {
    const castId = (value: string): string => value;
    castId(raw);
  }
  return castId<"A">(raw);
}

export function given(castId: number): number {
  return castId;
}

export const viaNamespace = ids.castId<"B">("b");
export const member = { castId: 1 }.castId;
