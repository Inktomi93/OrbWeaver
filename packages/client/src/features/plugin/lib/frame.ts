import type { PluginFrameCall, PluginFrameResult } from "@orb/contracts/plugin";
import { z } from "zod";

/** The frame→embedder message key. A NAMESPACED key, not a bare `{fn, args}`, so a message meant for some other
 *  listener on the page can never be read as a host call — and so this channel is greppable. */
const CALL_KEY = "orbPluginFrameCall";
// The embedder→frame reply key.
const PLUGIN_FRAME_RESULT_KEY = "orbPluginFrameResult";

/** A call's correlation id, MINTED BY THE FRAME and echoed back verbatim. It is UNTRUSTED and carries no
 *  authority whatsoever — it never keys a host-side map, never selects a plugin, and never picks a capability;
 *  it exists so the frame's own code can match a reply to its own promise. The grammar is bounded anyway,
 *  because an unbounded string echoed back into a document is a needless amplification.
 *
 *  A named `*Schema` const (referenced by identifier below) rather than an inline `z.string()`: the `orb/no-raw-id`
 *  rule reads an inline `z.string()` under an `*Id` key as a dropped FK brand, and this is the opposite — a
 *  value the FRAME mints and we treat as opaque, which is exactly why it must NOT be branded (a brand would
 *  claim it is one of our ids). */
const CALL_ID_MAX = 64;
const callIdSchema = z.string().min(1).max(CALL_ID_MAX);
/** The proxied host-function name, e.g. `"chat.listMessages"`. Bounded HERE and RE-GATED SERVER-SIDE against
 *  `UI_PROXYABLE ∩ grants` — this cap is a wire bound, never the authorization. */
const CALL_FN_MAX = 64;
/** The embedder's per-frame in-flight ceiling. A hostile frame can post as fast as it likes; without this its
 *  parent would queue an unbounded number of relayed calls. Mirrors the server membrane's
 *  `HOST_CALLS_IN_FLIGHT_MAX` posture at an order of magnitude smaller, because a frame is one surface. */
export const PLUGIN_FRAME_CALLS_IN_FLIGHT_MAX = 4;

const frameCallSchema = z
  .object({
    [CALL_KEY]: z
      .object({
        callId: callIdSchema,
        fn: z.string().min(1).max(CALL_FN_MAX),
        args: z.unknown(),
      })
      .strip(),
  })
  .strip();

/**
 * Parse ONE `MessageEvent.data` into a host call, or `undefined` for anything that is not one.
 *
 * `undefined` is the whole point of the return type: the embedder's listener sees EVERY message its own frame
 * sends, including the card-frame height report (`{orbCardFrameHeight}`) that rides the same window, plus
 * whatever a hostile document invents. A parser that threw, or that returned a partly-populated object, would
 * push the "is this even a call" decision back to the call site. It cannot: it returns a call or nothing.
 *
 * The SENDER check is NOT here and must not be moved here — it needs the embedder's iframe ref, which is DOM,
 * and this package is isomorphic. Both halves are required; see the file header.
 */
export function parsePluginFrameCall(data: unknown): PluginFrameCall | undefined {
  const parsed = frameCallSchema.safeParse(data);
  if (!parsed.success) {
    return;
  }
  const call = parsed.data[CALL_KEY];
  return { callId: call.callId, fn: call.fn, args: call.args };
}

/** Wrap a result in the namespaced envelope the frame listens for. One home, so the key the embedder posts and
 *  the key a plugin author is promised are the same string by construction. */
export function pluginFrameResultMessage(result: PluginFrameResult): Record<string, PluginFrameResult> {
  return { [PLUGIN_FRAME_RESULT_KEY]: result };
}

/** The refusal a frame gets when no relay is wired, when the named function is not proxyable, or when the call
 *  is refused server-side. ONE sentence for every refusal arm, deliberately: a frame learns that its call did
 *  not happen and learns nothing about WHY, because the difference between "you lack this grant" and "that
 *  function does not exist" is an oracle a hostile document should not get for free. */
export const PLUGIN_FRAME_CALL_REFUSED = "refused";
