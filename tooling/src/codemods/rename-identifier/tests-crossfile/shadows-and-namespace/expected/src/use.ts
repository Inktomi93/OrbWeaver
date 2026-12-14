import * as ids from "./ids.ts";
import { brandId } from "./ids.ts";

export function mixed(raw: string): string {
  {
    const castId = (value: string): string => value;
    castId(raw);
  }
  return brandId<"A">(raw);
}

export function given(castId: number): number {
  return castId;
}

export const viaNamespace = ids.brandId<"B">("b");
export const member = { castId: 1 }.castId;
