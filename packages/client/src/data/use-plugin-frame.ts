// The CLIENT half of the plugin-frame doorway: mint a routed frame URL for ONE
// registered `frame`-tier surface, so it renders as a DOCUMENT WITH ITS OWN CSP. Raw fetch, not tRPC — the route
// is a Hono handler serving an HTML document (`entry/http/plugin-frame.ts`).
//
// The request is a SELECTOR plus theme values: `{pluginId, surfaceId, themeTokens, fontFamily}`. It carries no
// document bytes and no policy field, and `strictObject` on the server refuses a smuggled key outright — so
// nothing this file sends can widen a policy or choose what gets rendered, which is why it may run in the
// browser at all. A successful mint is a MOUNTED resource: cleanup DELETEs its capability handle, which also
// closes the installed-asset URLs injected into that document.
//
// NEVER A FLOOR. This is the one place where the plugin frame deliberately diverges from `useCardFrame`: a failed CARD
// mint falls back to the srcdoc floor, which is strictly TIGHTER and still paints the card. A plugin frame has no such
// floor — the srcdoc arm is script-DEAD (it inherits the app's `script-src 'self'`), and a script-dead plugin frame is
// a blank box pretending to be a surface. So a failed mint answers its fault class and the caller draws the frame's
// error state in its place (D375), so a broken surface never reads as an empty one.

import { CSRF_HEADER } from "@orb/contracts/identity";
import type { PluginFrameMintRequest, pluginFrameMintRequestSchema } from "@orb/contracts/plugin";
import { PLUGIN_FRAME_ROUTE, pluginFrameMintResponseSchema } from "@orb/contracts/plugin";
import { isFetchFailure } from "@orb/kit/fetch-failure";
import { parseJsonText } from "@orb/kit/json";
import type { FrameMintFault } from "@orb/ui/frame-fault";
import { isFrameMintUnreachable, RETRYABLE_FRAME_FAULTS } from "@orb/ui/frame-fault";
import { useEffect, useState } from "react";
import type { z } from "zod";
import { logFrameFault, surfaceDeferredFailure } from "#lib";

export type PluginFrameRequest = Readonly<z.input<typeof pluginFrameMintRequestSchema>> & Pick<PluginFrameMintRequest, "pluginId">;

function pluginFrameMintBody(request: PluginFrameRequest): PluginFrameMintRequest {
  return {
    pluginId: request.pluginId,
    surfaceId: request.surfaceId,
    themeTokens: { ...request.themeTokens },
    styleTokens: { ...request.styleTokens },
    ...(request.fontFamily === undefined ? {} : { fontFamily: request.fontFamily }),
  };
}

/** Where one plugin frame's mint stands: still answering, a routed URL, or the fault that stopped it. A fault the reader
 *  can clear carries `retry`, which mints again. */
export type PluginFrameMint =
  | { readonly state: "pending" }
  | { readonly state: "routed"; readonly url: string }
  | { readonly state: "faulted"; readonly fault: FrameMintFault; readonly retry: (() => void) | undefined };

type MintAnswer = { readonly state: "routed"; readonly url: string } | { readonly state: "faulted"; readonly fault: FrameMintFault };

const PENDING: PluginFrameMint = { state: "pending" };

/** POST one serialized mint body; a mint the network or the server refuses, or an answer that is not a mint, resolves
 *  to its fault (D375). Any other error rejects, and the hook throws it to the surface's error boundary. */
async function mintPluginFrame(body: string): Promise<MintAnswer> {
  let response: Response;
  try {
    response = await fetch(PLUGIN_FRAME_ROUTE, {
      method: "POST",
      headers: { [CSRF_HEADER]: "1", "Content-Type": "application/json" },
      body,
    });
  } catch (error) {
    if (!isFrameMintUnreachable(error)) {
      throw error;
    }
    return { state: "faulted", fault: "mint-unreachable" };
  }
  if (!response.ok) {
    return { state: "faulted", fault: "mint-refused" };
  }
  // A body the network drops mid-read is the network's fault, not a refusal.
  let text: string;
  try {
    text = await response.text();
  } catch (error) {
    if (!isFrameMintUnreachable(error)) {
      throw error;
    }
    return { state: "faulted", fault: "mint-unreachable" };
  }
  const parsed = pluginFrameMintResponseSchema.safeParse(parseJsonText(text));
  return parsed.success ? { state: "routed", url: parsed.data.url } : { state: "faulted", fault: "mint-refused" };
}

/** Revoke a minted frame handle. Best-effort: teardown must never surface an error into React cleanup. */
async function revokePluginFrame(url: string): Promise<void> {
  // A DELETE the network drops strands only a server-side handle, which the frame-handle store expires on its own
  // (`live()` drops an entry past `expiresAt`, set from `FRAME_HANDLE_TTL_MS`). Any other error rejects to the error
  // boundary. A revoke draws no frame, so a dropped one is no frame fault and shows nothing (D375).
  try {
    // keepalive: the cleanup often runs as the page navigates away, which cancels an ordinary request and logs an aborted DELETE.
    await fetch(url, { method: "DELETE", headers: { [CSRF_HEADER]: "1" }, keepalive: true });
  } catch (error) {
    if (!isFetchFailure(error)) {
      throw error;
    }
  }
}

function revokeFrameInBackground(url: string): void {
  revokePluginFrame(url).catch(surfaceDeferredFailure);
}

/**
 * The mint for one plugin frame surface: pending while it resolves, then its routed URL or its fault.
 *
 * The state carries the BODY it resolved for, not a bare URL — that is what lets the stale case be answered
 * during RENDER (`resolved.body !== body ⇒ pending`) instead of by a synchronous `setState` inside the effect,
 * which is a cascading render and which React's own lint bans. The `useCardFrame` mint's shape, for the same reason.
 */
export function usePluginFrameMint(request: PluginFrameRequest | undefined): PluginFrameMint {
  const [resolved, setResolved] = useState<
    { readonly key: string; readonly answer: MintAnswer } | { readonly key: string; readonly defect: unknown } | undefined
  >(undefined);
  // A retry mints the same body again under a fresh round.
  const [round, setRound] = useState(0);
  const body = request === undefined ? undefined : JSON.stringify(pluginFrameMintBody(request));
  const key = body === undefined ? undefined : `${String(round)}:${body}`;

  useEffect(() => {
    if (body === undefined || key === undefined) {
      return;
    }
    let live = true;
    let handle: string | undefined;
    const pending = mintPluginFrame(body);
    // `mintPluginFrame` answers every mint fault by its class (D375). An unrecognised error is held and thrown during
    // the next render, so it reaches the surface's error boundary; an unmounted surface has no boundary, so its error
    // goes to the page's global handler.
    pending
      .then((answer) => {
        if (answer.state === "faulted") {
          logFrameFault("plugin", answer.fault);
        } else {
          handle = answer.url;
          if (!live) {
            revokeFrameInBackground(answer.url);
          }
        }
        if (live) {
          setResolved({ key, answer });
        }
      })
      .catch((error: unknown) => {
        if (live) {
          setResolved({ key, defect: error });
        } else {
          surfaceDeferredFailure(error);
        }
      });
    return (): void => {
      live = false;
      if (handle !== undefined) {
        revokeFrameInBackground(handle);
      }
    };
  }, [body, key]);

  // A handle NEVER outlives the bytes it was minted for: a theme flip or a different surface changes `body`,
  // and until the new mint answers the mint is pending.
  if (key === undefined || resolved?.key !== key) {
    return PENDING;
  }
  if ("defect" in resolved) {
    throw resolved.defect;
  }
  const settled = resolved.answer;
  const retry = (): void => {
    setRound(round + 1);
  };
  return settled.state === "faulted" ? { ...settled, retry: RETRYABLE_FRAME_FAULTS.has(settled.fault) ? retry : undefined } : settled;
}
