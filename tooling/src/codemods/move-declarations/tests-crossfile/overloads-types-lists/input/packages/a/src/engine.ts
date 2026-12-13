// Règles de réponse — the non-ASCII text above every edit checks byte offsets.
import type { Shape } from "./shape.ts";
import { tidy, widen } from "./text.ts";

/** A parsed reply. */
type Reply = Shape & { readonly text: string };

function parse(value: string): Reply;
function parse(value: number): Reply;
// The implementation reads both overloads.
function parse(value: string | number): Reply {
  return { size: 1, text: tidy(String(value)) };
}

const other = widen("x");

export { other, parse, type Reply };
