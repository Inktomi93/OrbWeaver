// The CLIENT half of the trust-gated card-frame doorway: mint a routed frame URL for a card's exact bytes,
// so the sandbox renders as a DOCUMENT WITH ITS OWN CSP instead of a `srcdoc` blob that inherits ours.
// Raw fetch, not tRPC — the route is a Hono handler serving an HTML document (`entry/http/card-frame.ts`).
//
// The request names `chatId` + `characterId` as a POLICY SELECTOR only; the SERVER resolves that
// character's `renderPolicy` off the membership-gated roster and decides the frame's CSP. Nothing this file
// sends can widen a policy, which is why it may run in the browser at all.
//
// DEGRADE, NEVER BLOCK: an unauthenticated, offline, rate-limited or otherwise failed mint resolves to its frame fault
// (D375), and `SandboxFrame` renders the srcdoc FLOOR — a strictly TIGHTER frame (it inherits the app document's policy
// on top of its own). A card is never blank because the door was shut; the caller draws the fault's error state with it.

import type { CardFrameMintRequest, CardFrameMintResponse, cardFrameMintRequestSchema, RenderPolicy } from "@orb/contracts/chat";
import { CARD_FRAME_MINTS_IN_FLIGHT, CARD_FRAME_ROUTE, cardFrameMintResponseSchema } from "@orb/contracts/chat";
import { CSRF_HEADER } from "@orb/contracts/identity";
import { viewerRunsCardScripts } from "@orb/contracts/settings";
import type { CharacterId } from "@orb/kit/ids";
import { parseJsonText } from "@orb/kit/json";
import type { FrameFloorFault, FrameKind, FrameMintFault, RoutedFrameFault } from "@orb/ui/frame-fault";
import { isFrameMintUnreachable, RETRYABLE_FRAME_FAULTS } from "@orb/ui/frame-fault";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { z } from "zod";
import { logFrameFault, surfaceDeferredFailure } from "#lib";
import { forgetIfCurrent, rememberBounded } from "./bounded-memo.ts";
import { roomRosterOptions, useTRPC } from "./trpc.ts";
import { useGatedQuery } from "./use-gated-query.ts";

export type CardFrameRequest = Readonly<z.input<typeof cardFrameMintRequestSchema>> & Pick<CardFrameMintRequest, "chatId" | "characterId">;

/** Per-tab memo so a re-render, a collapse/expand, or a lightbox open re-uses one handle instead of minting
 *  a fresh document per paint. Keyed on the attempt, the script consents the viewer can read, and the SERIALIZED
 *  REQUEST BODY, which together are the effect's trigger — a theme flip, a different character, or a change to the
 *  character's resolved step or the viewer's own switch changes the key, hence mints anew rather than
 *  serving a frame built under a stale palette or a stale grant. A serve only ever narrows a grant, so a consent
 *  that rose reaches the frame only through a new mint.
 *
 *  BOUNDED (#711 D3): each distinct body is a fresh key, so a long session with many theme flips / cards
 *  would grow this map without limit. `rememberBounded` caps it at {@link MINTED_CACHE_CAP} with LRU
 *  eviction — a re-served frame just re-mints, which is exactly what a genuinely-evicted stale key already does. */
const minted = new Map<string, Promise<MintAnswer | MintRefusal>>();

/** A routed mint: the document's URL and what the server granted it. */
type MintAnswer = Pick<CardFrameMintResponse, "url" | "granted">;

/** A mint that did not answer with a document, by its fault class. */
interface MintRefusal {
  readonly fault: FrameMintFault;
}

/** Cap on the per-tab mint memo. Comfortably above the handful of distinct card bodies a chat shows at once;
 *  older keys (a since-replaced theme, a closed archive) evict rather than accreting for the tab's lifetime. */
const MINTED_CACHE_CAP = 128;

function cardFrameMintBody(request: CardFrameRequest): CardFrameMintRequest {
  return {
    chatId: request.chatId,
    characterId: request.characterId,
    html: request.html,
    ...(request.css === undefined ? {} : { css: request.css }),
    themeTokens: { ...request.themeTokens },
    styleTokens: { ...request.styleTokens },
    ...(request.fontFamily === undefined ? {} : { fontFamily: request.fontFamily }),
    ...(request.rootAttributes === undefined ? {} : { rootAttributes: { ...request.rootAttributes } }),
    ...(request.forming === true ? { forming: true } : {}),
    ...(request.carriedFrom === undefined ? {} : { carriedFrom: [...request.carriedFrom] }),
  };
}

// The tab's mints in flight, queued to the server's per-account bound so a transcript of framed replies never earns
// a 429 from one tab.
let mintsRunning = 0;
const mintQueue: (() => void)[] = [];

async function takeMintSlot(): Promise<void> {
  if (mintsRunning < CARD_FRAME_MINTS_IN_FLIGHT) {
    mintsRunning += 1;
    return;
  }
  await new Promise<void>((resolve) => {
    mintQueue.push(resolve);
  });
}

function releaseMintSlot(): void {
  const next = mintQueue.shift();
  if (next === undefined) {
    mintsRunning -= 1;
  } else {
    next();
  }
}

/** POST one serialized mint body; a mint the network or the server refuses, or an answer that is not a mint, resolves
 *  to its fault (the caller renders the floor and the fault's error state). Any other error rejects. */
async function mintCardFrame(body: string): Promise<MintAnswer | MintRefusal> {
  await takeMintSlot();
  try {
    return await postMint(body);
  } finally {
    releaseMintSlot();
  }
}

// The mint's faults are D375's mint classes; an error no predicate recognises rejects, and the hook throws it to the
// surface's error boundary.
async function postMint(body: string): Promise<MintAnswer | MintRefusal> {
  let response: Response;
  try {
    response = await fetch(CARD_FRAME_ROUTE, {
      method: "POST",
      headers: { [CSRF_HEADER]: "1", "Content-Type": "application/json" },
      body,
    });
  } catch (error) {
    if (!isFrameMintUnreachable(error)) {
      throw error;
    }
    return { fault: "mint-unreachable" };
  }
  if (!response.ok) {
    return { fault: "mint-refused" };
  }
  // A body the network drops mid-read is the network's fault, not a refusal.
  let text: string;
  try {
    text = await response.text();
  } catch (error) {
    if (!isFrameMintUnreachable(error)) {
      throw error;
    }
    return { fault: "mint-unreachable" };
  }
  const parsed = cardFrameMintResponseSchema.safeParse(parseJsonText(text));
  return parsed.success ? { url: parsed.data.url, granted: parsed.data.granted } : { fault: "mint-refused" };
}

/** Where one mint stands: still answering, answered with a routed URL and its grant, a frame with no room to mint in
 *  (the floor), or a frame its fault stopped (the floor and the fault's error state). The grant is what the frame's
 *  notices read: whether this document runs scripts is its own, never a guess. A fault the reader can clear carries
 *  `retry`, which mints the same bytes again. */
type CardFrameMint =
  | { readonly state: "pending" }
  | { readonly state: "routed"; readonly url: string; readonly granted: CardFrameMintResponse["granted"] }
  | { readonly state: "floor" }
  | { readonly state: "faulted"; readonly fault: RoutedFrameFault; readonly retry: (() => void) | undefined };

type MintOutcome = Exclude<CardFrameMint, { readonly state: "faulted" }> | { readonly state: "faulted"; readonly fault: RoutedFrameFault };

// Each attempt mints under its own key: the first, the one re-mint a miss earns, and each retry the reader asks for.
function mintKey(attempt: number, consents: string, body: string): string {
  return `${String(attempt)}:${consents}:${body}`;
}

// The script consents this viewer can read for a mint's selector, as one key part: the selected author's resolved
// policy on the roster, which carries the install's default for an inheriting author, and the viewer's own switch.
// `undefined` while either read is still loading: minting then would spend a mint whose key the landing read changes,
// so the frame waits instead. A read that failed is settled and counts as unknown.
function useMintConsents(request: CardFrameRequest | undefined): string | undefined {
  const trpc = useTRPC();
  const settingsRead = useQuery(trpc.settings.getUserSettings.queryOptions());
  const roomRead = useGatedQuery(request?.chatId, (id) => roomRosterOptions(trpc, { chatId: id }));
  if (settingsRead.isLoading || roomRead.isLoading) {
    return undefined;
  }
  const settings = settingsRead.data;
  const room = roomRead.data;
  const policyOf = (characterId: CharacterId): RenderPolicy | null =>
    room?.participants.find((participant) => participant.characterId === characterId)?.renderPolicy ?? null;
  const seatPolicy = request?.characterId === null || request?.characterId === undefined ? null : policyOf(request.characterId);
  return JSON.stringify([
    settings === undefined ? null : viewerRunsCardScripts(settings),
    seatPolicy ?? room?.narratorRender?.renderPolicy ?? null,
    // A carried author's media setting narrows the grant, so one that rises mints anew too.
    (request?.carriedFrom ?? []).map(policyOf),
  ]);
}

// A forming mint's grant reads no consent (the server caps it static with no external media), so its key carries this
// in place of the consents, and it waits for none of their reads.
const FORMING_CONSENTS = "forming";

// The bodies that already spent their one re-mint in this tab. A card can claim its handle lost on every load, so the
// re-mint a miss earns is spent once per body per tab, not once per mount: a later miss for that body is a lost handle.
const remintSpent = new Map<string, true>();

// A miss means the server dropped the handle, so every handle the tab remembers for these bytes goes: a remount mints
// afresh instead of serving a handle that is gone. Answers whether these bytes may still mint once more.
function forgetMints(request: CardFrameRequest | undefined, consents: string | undefined, lastAttempt: number): boolean {
  if (request === undefined || consents === undefined) {
    return false;
  }
  const body = JSON.stringify(cardFrameMintBody(request));
  for (let attempt = 0; attempt <= lastAttempt; attempt += 1) {
    minted.delete(mintKey(attempt, consents, body));
  }
  if (remintSpent.has(body)) {
    return false;
  }
  rememberBounded(remintSpent, body, true, MINTED_CACHE_CAP);
  return true;
}

/** Which routed card frame a mint draws, which a fault's log names. */
export type CardFrameKind = Extract<FrameKind, "card" | "reply">;

/** One routed frame's mint, and the two ways its caller learns the handle is no use. */
export interface CardFrame {
  readonly mint: CardFrameMint;
  /** The frame loaded the server's miss notice (`SandboxFrame.onMissing`): the handle expired or was evicted. The
   *  tab's first miss for these bytes mints them again; any later one faults the frame with a lost handle. */
  readonly onMissing: () => void;
  /** The routed frame fell to its floor (`SandboxFrame.onFloor`): from now on {@link CardFrame.mint} is that fault. */
  readonly giveUp: (fault: FrameFloorFault) => void;
}

/**
 * The ONE mint hook for a routed card frame, card or styled reply: the mint for these exact bytes, re-minted when its
 * handle is gone (once per body per tab), then the lost handle's fault. A pending mint and a faulted one stay apart, so a
 * caller can hold a stand-in for the first and draw its floor and error state for the second.
 *
 * `request === undefined` is the "no room context" arm — a story mount, the rpg card archive before a chat
 * is threaded — and never mints. That arm is not a degradation to apologise for: without a chat there is no
 * roster, so there is no trust verdict to widen anything with.
 */
export function useCardFrame(request: CardFrameRequest | undefined, kind: CardFrameKind): CardFrame {
  // `reminted` spends the one re-mint a miss earns per attempt round; a retry starts a fresh round.
  const [{ attempt, reminted }, setTries] = useState({ attempt: 0, reminted: false });
  const [stopped, setStopped] = useState<RoutedFrameFault | undefined>(undefined);
  const read = useMintConsents(request);
  const consents = request?.forming === true ? FORMING_CONSENTS : read;
  const mint = useCardFrameMint(request, attempt, consents, kind);
  const stop = (fault: RoutedFrameFault): void => {
    logFrameFault(kind, fault);
    setStopped(fault);
  };
  const retry = (): void => {
    setStopped(undefined);
    setTries({ attempt: attempt + 1, reminted: false });
  };
  const outcome: MintOutcome = stopped === undefined ? mint : { state: "faulted", fault: stopped };
  return {
    mint: outcome.state === "faulted" ? { ...outcome, retry: RETRYABLE_FRAME_FAULTS.has(outcome.fault) ? retry : undefined } : outcome,
    onMissing: (): void => {
      if (forgetMints(request, consents, attempt) && !reminted) {
        setTries({ attempt: attempt + 1, reminted: true });
      } else {
        stop("handle-lost");
      }
    },
    giveUp: stop,
  };
}

// A higher `attempt` mints the same bytes again instead of reusing the tab's handle.
function useCardFrameMint(request: CardFrameRequest | undefined, attempt: number, consents: string | undefined, kind: CardFrameKind): MintOutcome {
  // The state carries the KEY it resolved for, not a bare URL. That is what lets the stale case be answered
  // during RENDER (`resolved.key !== key ⇒ pending`) instead of by a synchronous `setState` inside the
  // effect — which is a cascading render, and which React's own lint bans. So the only `setState` here is
  // the async one in the mint's callback: the legitimate "an external system answered" shape.
  const [resolved, setResolved] = useState<
    { readonly key: string; readonly answer: MintAnswer | MintRefusal } | { readonly key: string; readonly defect: unknown } | undefined
  >(undefined);
  // The serialized body and its attempt key are the effect's dependencies — strings, so they compare by value
  // where `request` (a fresh object every render) would re-mint on every paint.
  const body = request === undefined ? undefined : JSON.stringify(cardFrameMintBody(request));
  const key = body === undefined || consents === undefined ? undefined : mintKey(attempt, consents, body);

  useEffect(() => {
    if (body === undefined || key === undefined) {
      return;
    }
    let live = true;
    const pending = minted.get(key) ?? mintCardFrame(body);
    rememberBounded(minted, key, pending, MINTED_CACHE_CAP);
    // `mintCardFrame` answers every mint fault by its class (D375). An unrecognised error is held and thrown during the
    // next render, so it reaches the surface's error boundary; an unmounted frame has no boundary, so its error goes to
    // the page's global handler.
    pending
      .then((settled) => {
        // A FAILED MINT IS NOT AN ANSWER, so it must not be remembered as one: caching a 401, an offline blip or a
        // version-skewed body's settled refusal would serve one bad second to those exact bytes for the rest of the
        // tab's life. Evicted OUTSIDE the `live` gate — an unmounted card must not leave the poison behind for its
        // neighbours.
        if ("fault" in settled) {
          forgetIfCurrent(minted, key, pending);
          logFrameFault(kind, settled.fault);
        }
        if (live) {
          setResolved({ key, answer: settled });
        }
      })
      .catch((error: unknown) => {
        forgetIfCurrent(minted, key, pending);
        if (live) {
          setResolved({ key, defect: error });
        } else {
          surfaceDeferredFailure(error);
        }
      });
    return (): void => {
      live = false;
    };
  }, [body, key, kind]);

  // A handle NEVER outlives the bytes it was minted for: a theme flip, a different character, or dropping
  // the room context all change `body`. No request draws the floor; a request stays pending until its consents load
  // and its own mint answers.
  if (body === undefined) {
    return { state: "floor" };
  }
  if (key === undefined || resolved?.key !== key) {
    return { state: "pending" };
  }
  if ("defect" in resolved) {
    throw resolved.defect;
  }
  const { answer } = resolved;
  return "fault" in answer ? { state: "faulted", fault: answer.fault } : { state: "routed", url: answer.url, granted: answer.granted };
}
