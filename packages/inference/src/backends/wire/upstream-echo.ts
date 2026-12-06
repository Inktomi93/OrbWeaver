// The UPSTREAM ECHO: a router that can be asked to return the body it forwarded to the upstream. Each way of asking is
// one row: the body path whose `true` asks, and the path, in the stream's first data frame, that answers. The capture
// (`v4/fetch.ts`) reads a row and never a vendor's field name, so a router that echoes another way is one more row.
// A route names its row through `upstreamEchoOf`.

import { isPlainObject } from "@orb/kit/guards";
import { parseJsonText } from "@orb/kit/json";
import type { Resolved } from "#src/contract/resolved.ts";
import type { EchoSpelling } from "#src/contract/wire.ts";
import { sseDataPayload } from "../http/sse.ts";

/** Each registered way a router echoes its upstream body. */
const UPSTREAM_ECHOES = ["openrouter-debug"] as const;
type UpstreamEcho = (typeof UPSTREAM_ECHOES)[number];

export const UPSTREAM_ECHO_SPELLINGS = {
  // OpenRouter's `debug.echo_upstream_body`: the request field, and the same path on the stream's first frame.
  "openrouter-debug": { ask: ["debug", "echo_upstream_body"], answer: ["debug", "echo_upstream_body"] },
} as const satisfies Record<UpstreamEcho, EchoSpelling>;

/** The echo row a route speaks, or `null` when it echoes nothing. */
export function upstreamEchoOf(connection: Pick<Resolved, "wire" | "dialect">): EchoSpelling | null {
  return connection.wire === "openai-compat" && connection.dialect === "openrouter" ? UPSTREAM_ECHO_SPELLINGS["openrouter-debug"] : null;
}

function valueAt(root: unknown, path: readonly string[]): unknown {
  let value = root;
  for (const key of path) {
    if (!isPlainObject(value)) {
      return undefined;
    }
    value = value[key];
  }
  return value;
}

/** Does the FINAL outgoing body ask for the echo? Read off the body this transport builds, so a router that echoes
 *  unasked leaves no field behind. */
export function asksEcho(spelling: EchoSpelling | null, body: Record<string, unknown> | null): boolean {
  return spelling !== null && valueAt(body, spelling.ask) === true;
}

/** The body the router says it forwarded, off the stream's FIRST data frame. `undefined` when that frame carries none:
 *  a router that ignored the ask, a non-streaming reply, or a head cut mid-frame. */
export function echoedBodyOf(spelling: EchoSpelling, text: string): Record<string, unknown> | undefined {
  for (const line of text.split("\n")) {
    const payload = sseDataPayload(line.trim());
    if (payload === undefined) {
      continue;
    }
    const echoed = valueAt(parseJsonText(payload), spelling.answer);
    return isPlainObject(echoed) ? echoed : undefined;
  }
  return undefined;
}
