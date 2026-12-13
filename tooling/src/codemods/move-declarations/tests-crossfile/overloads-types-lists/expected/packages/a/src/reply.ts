// The reply's own module: the moved parse lands below what it already holds.
import { widen, tidy } from "./text.ts";
import type { Shape } from "./shape.ts";

export const padded = widen("reply");

/** A parsed reply. */
export type Reply = Shape & { readonly text: string };

export function parse(value: string): Reply;
export function parse(value: number): Reply;
// The implementation reads both overloads.
export function parse(value: string | number): Reply {
  return { size: 1, text: tidy(String(value)) };
}
