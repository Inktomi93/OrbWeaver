// The UPSTREAM ECHO: a router that can be asked to return the body it forwarded to the upstream. Each way of asking is
// one row: the body path whose `true` asks, and the path, in the first data frame that carries it, that answers. Chat
// completions answers on the stream's first frame; Responses answers on a `response.debug` frame after the envelope's. The capture
// (`language-model/fetch.ts`) reads a row and never a vendor's field name, so a router that echoes another way is one more row.
// A server names its row in `features.upstreamEcho` (`UPSTREAM_ECHOES` in `@orb/contracts/inference`).

import type { EchoSpelling } from "@orb/contracts/inference";
import { ECHO_SPELLINGS } from "@orb/contracts/inference";
import { isPlainObject } from "@orb/kit/guards";
import { parseJsonText } from "@orb/kit/json";
import type { Resolved } from "#src/contract/resolved.ts";
import { sseDataPayload } from "../http/sse.ts";

/** The echo row the route's server states, or `null` when it echoes nothing. */
export function upstreamEchoOf(connection: Pick<Resolved, "features">): EchoSpelling | null {
  const echo = connection.features.upstreamEcho;
  return echo === undefined ? null : ECHO_SPELLINGS[echo];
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

/** The body the router says it forwarded, off the first data frame that carries one. `undefined` when none in the head
 *  does: a router that ignored the ask, a non-streaming reply, or a head cut mid-frame. */
export function echoedBodyOf(spelling: EchoSpelling, text: string): Record<string, unknown> | undefined {
  for (const line of text.split("\n")) {
    const payload = sseDataPayload(line.trim());
    const echoed = payload === undefined ? undefined : valueAt(parseJsonText(payload), spelling.answer);
    if (isPlainObject(echoed)) {
      return echoed;
    }
  }
  return undefined;
}
