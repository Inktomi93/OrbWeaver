// The reply-side JSON extraction the structured turn and the planner share: pure, so it lives in the floor. A reply with
// markdown fences, prose padding or a thinking preamble still yields its first balanced object; a scan that never closes
// yields null and the caller says so.

import { isPlainObject } from "@orb/kit/guards";
import { parseJsonText } from "@orb/kit/json";

/**
 * Parse the first balanced `{…}` object out of an LLM reply, tolerant of markdown fences / prose padding /
 * a `<think>` preamble — the balanced-brace scan from the first `{` skips any wrapper. Quote- and escape-aware
 * so a `}` inside a string literal never closes the scan early. Returns the parsed object or `null`.
 * (Verbatim the mechanics of the retired discovery/substrate/json-extract.ts.)
 */
export function extractJsonObject(raw: string): Record<string, unknown> | null {
  const start = raw.indexOf("{");
  if (start === -1) {
    return null;
  }
  let depth = 0;
  for (let i = start; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === '"') {
      i = skipStringLiteral(raw, i);
    } else if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        return tryParse(raw.slice(start, i + 1));
      }
    }
  }
  return null;
}

/** Given `open` = the index of an opening `"`, return the index of the closing `"` (escape-aware), or the
 *  last index if the string is unterminated (the scan then falls through to the no-parse return). */
function skipStringLiteral(raw: string, open: number): number {
  for (let i = open + 1; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === "\\") {
      i += 1; // skip the escaped char
    } else if (ch === '"') {
      return i;
    }
  }
  return raw.length - 1;
}

// `null` is `extractJsonObject`'s null, which `parseStructured` turns into "no JSON object found in the reply". A guard,
// not a schema: a zod object copies the reply and drops an own `__proto__` key the model wrote.
function tryParse(slice: string): Record<string, unknown> | null {
  const parsed = parseJsonText(slice);
  return isPlainObject(parsed) ? parsed : null;
}
