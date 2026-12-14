// routeOrbSocket — the Playwright CT stub for the MULTIPLEXED socket (SSE-1 §12). The ONE SSE stub for
// `stream.connect` (it replaced the per-proc `routeChatStream`/`routeUserStream` helpers as their rooms
// folded), plus the thing a per-proc stub never needed: a LIFECYCLE RECORDER.
//
// A chat CT authors its scripted turn as `chat` FRAMES (`{ channel: "chat", chatId, seq, event }`) — the
// bus event rides verbatim under `event`, and `seq` is the durable cursor, so the attach synthetics (`chatOpened`/`historyTruncated`) are expressed by giving them the
// NON-ADVANCING cursor seq exactly as the server does.
//
// Why a handshake instead of a sleep. Under the multiplex the client attaches AFTER the socket is live, and
// the registry DROPS a frame for a room nobody joined (correct — the real server never sends one). So a stub
// that fulfills the whole body on connect would race: the frames could land before the attach. Instead the
// event-stream request AWAITS the expected attaches, then fulfills. Playwright route handlers are async and
// the request simply hangs until the handler resolves — which is what a stream does anyway.
//
// REPLAYABLE ON EVERY CONNECT, not first-only. The old chat stub served an empty body on reconnect, which is
// a latent flake the moment anything exercises a reconnect; this one replays the full script each time.
//
// USAGE — call routeTrpc FIRST (query/mutation traffic), then routeOrbSocket. Registered last, this handler
// runs first: it serves the event-stream request, records `stream.attach`/`stream.detach`, and falls through
// (`route.fallback()`) to routeTrpc for everything else — including answering the attach mutations, which
// routeTrpc resolves to `null` exactly as the real void-returning procedure does.

import type { SubscriptionErrorFrame } from "@orb/contracts/rpc";
import type { StreamFrame, StreamRoomRef } from "@orb/contracts/stream";
import { roomKey, streamAttachInputSchema } from "@orb/contracts/stream";
import { isPlainObject } from "@orb/kit/guards";
import type { Page, Request, Route } from "@playwright/test";

/** Anything the stub can put on the wire — a room frame, or the socket's typed terminal error. */
type ScriptedFrame = StreamFrame | SubscriptionErrorFrame;

/** One SSE frame in the tRPC shape (fields each `\n`-terminated, then a blank line dispatches it). */
function sseFrame(fields: { event?: string; data: string; id?: string }): string {
  let frame = "";
  if (fields.event !== undefined) {
    frame += `event: ${fields.event}\n`;
  }
  frame += `data: ${fields.data}\n`;
  if (fields.id !== undefined) {
    frame += `id: ${fields.id}\n`;
  }
  return `${frame}\n`;
}

/** connected → each frame with its per-socket ORDINAL id → return (clean close). */
function socketBody(frames: readonly ScriptedFrame[], includeReturn: boolean): string {
  const out: string[] = [sseFrame({ event: "connected", data: JSON.stringify({}) })];
  for (const [i, frame] of frames.entries()) {
    out.push(sseFrame({ data: JSON.stringify(frame), id: String(i + 1) }));
  }
  if (includeReturn) {
    out.push(sseFrame({ event: "return", data: "" }));
  }
  return out.join("");
}

/** Unvalidated, unnormalized `stream.attach` wire observations; neither the ref nor cursor proves server admission. */
interface AttachRequest {
  readonly ref: unknown;
  readonly sinceSeq: unknown;
}

/** Passive wire observations; no method proves server admission. Only {@link OrbSocketRecorder.attachRequests} keeps
 *  a malformed input; the room lenses hold the refs that pass the server's attach schema. */
export interface OrbSocketRecorder {
  /** How many `stream.connect` EventSource requests were served. ONE per page is the invariant. */
  readonly connects: () => number;
  /** Every well-formed attached room ref, in call order — the "did this surface open a room it shouldn't?" lens. */
  readonly attaches: () => readonly StreamRoomRef[];
  /** Every attach input as sent, malformed ones included, WITH its replay request — the lens for "did this room ask for a replay?". */
  readonly attachRequests: () => readonly AttachRequest[];
  readonly detaches: () => readonly StreamRoomRef[];
  /** Attached room KEYS (`"user"` / `"rpg:<id>"` / `"workloads:<id>"`) — the terse form for an assertion. */
  readonly attachedChannels: () => readonly string[];
  /**
   * Resolves once the first connection's body, scripted frames included, has been handed to the page; rejects when the
   * handshake fails first. Await it before asserting what the frames render, so the assertion's deadline covers the
   * client's handling of the frames and not the mount's boot and attach round trips.
   */
  readonly served: () => Promise<void>;
}

export interface RouteOrbSocketOptions {
  /** Frames for each connection; a supplier can await producer events and must release its subscription when the signal
   *  aborts, which it does when the page closes or gives up on that connection. A supplier takes frames for the
   *  connection it serves, so on abort it hands over nothing: what it returns then is not served. */
  readonly frames?: readonly ScriptedFrame[] | ((signal: AbortSignal) => Promise<readonly ScriptedFrame[]>);
  /** Serve the body only once this many attach entries have been admitted (the handshake). @defaultValue 0 */
  readonly awaitAttaches?: number;
  /**
   * Serve the body only once each of these rooms has an admitted attach entry. A count cannot say which room the
   * attaches were for: the always-on `notifications` room attaches first, so `awaitAttaches: 1` is met before a chat room
   * has joined, and frames scripted for that room reach a registry that drops them.
   */
  readonly awaitRooms?: readonly StreamRoomRef[];
  /** Emit the terminal `return` frame so the EventSource closes cleanly. @defaultValue true */
  readonly closeStream?: boolean;
  /**
   * End the FIRST connection's body WITHOUT the terminal `return` frame, so the EventSource sees an EOF and
   * tRPC's link RECONNECTS. This is the only way a CT reaches the gap-heal, which is deliberately skipped on
   * a room's first live edge (BOOT-4X, `data/stream/room-registry.ts`). Every later connection closes cleanly,
   * so the reconnect happens exactly once. @defaultValue false
   */
  readonly dropFirstConnection?: boolean;
  /** Consecutive EOF connections for multi-episode recovery schedules. */
  readonly dropConnectionCount?: number;
  /** Process identity per connection; the last value persists for subsequent reconnects. */
  readonly serverInstanceIds?: readonly string[];
}

const DEFAULT_SERVER_INSTANCE_ID = "orb-ct-server";

// One decoded input with its position in the request, which is also its position in a batched response.
interface DecodedAttach {
  readonly entry: number;
  readonly request: AttachRequest;
}

/** Decode the `stream.attach`/`stream.detach` inputs out of a (possibly batched) tRPC mutation request. */
function decodeStreamAttaches(req: Request, url: URL, wanted: "attach" | "detach"): DecodedAttach[] {
  const procs = decodeURIComponent(url.pathname.split("/api/trpc/")[1] ?? "").split(",");
  if (!procs.includes(`stream.${wanted}`)) {
    return [];
  }
  let body: unknown;
  try {
    body = req.postDataJSON();
  } catch {
    return [];
  }
  const isBatch = url.searchParams.get("batch") === "1";
  const inputBody = isBatch ? body : { 0: body };
  const byIndex = typeof inputBody === "object" && inputBody !== null ? inputBody : {};
  const attaches: DecodedAttach[] = [];
  for (const [i, proc] of procs.entries()) {
    if (proc !== `stream.${wanted}`) {
      continue;
    }
    const input: unknown = Reflect.get(byIndex, String(i));
    if (isPlainObject(input) && input["ref"] !== undefined) {
      attaches.push({ entry: i, request: { ref: input["ref"], sinceSeq: input["sinceSeq"] ?? null } });
    }
  }
  return attaches;
}

// The rooms the observed refs name, read through the server's own attach schema. A malformed ref names no room the
// server would open, so it stays only in the raw observations.
function roomRefs(requests: readonly AttachRequest[]): StreamRoomRef[] {
  return requests.flatMap(({ ref }) => {
    const parsed = streamAttachInputSchema.shape.ref.safeParse(ref);
    return parsed.success ? [parsed.data] : [];
  });
}

// The transport answers HTTP 200 for a batch that holds a refusal and for a scripted `trpcError`, so the status cannot
// say which entry the server admitted. Only an entry's own `result` member does; a refusal carries `error` instead.
function admittedRefs(body: unknown, isBatch: boolean, decoded: readonly DecodedAttach[]): StreamRoomRef[] {
  const envelopes: unknown = isBatch ? body : { 0: body };
  if (typeof envelopes !== "object" || envelopes === null) {
    return [];
  }
  return roomRefs(
    decoded
      .filter(({ entry }) => {
        const envelope: unknown = Reflect.get(envelopes, String(entry));
        return typeof envelope === "object" && envelope !== null && Object.hasOwn(envelope, "result");
      })
      .map(({ request }) => request),
  );
}

/** Matches the ONE multiplexed socket subscription (`stream.connect`) — the procedure
 *  `use-orb-socket.ts` opens. Exported as the sibling of `isImpersonateStreamRequest`: a CT that watches
 *  socket connects needs the same predicate the stub routes on, or the two drift. */
function isOrbSocketRequest(request: { url: () => string }): boolean {
  return request.url().includes("stream.connect");
}

/** Stub the ONE multiplexed socket and record its lifecycle. Non-socket traffic falls through to routeTrpc. */
export async function routeOrbSocket(page: Page, opts: RouteOrbSocketOptions = {}): Promise<OrbSocketRecorder> {
  const frames = opts.frames ?? [];
  const awaitAttaches = opts.awaitAttaches ?? 0;
  const awaitedRooms = (opts.awaitRooms ?? []).map(roomKey);
  const closeStream = opts.closeStream ?? true;
  const dropConnectionCount = opts.dropConnectionCount ?? Number(opts.dropFirstConnection ?? false);
  const serverInstanceIds = opts.serverInstanceIds ?? [DEFAULT_SERVER_INSTANCE_ID];
  const attached: AttachRequest[] = [];
  const detached: AttachRequest[] = [];
  let connects = 0;
  let admittedAttaches = 0;
  const admittedRooms = new Set<string>();
  const handshake = Promise.withResolvers<boolean>();
  const served = Promise.withResolvers<void>();
  // A case that never awaits `served` must not see the handshake's failure as an unhandled rejection.
  void served.promise.catch(() => undefined);
  const pendingAttaches = new Map<Request, readonly DecodedAttach[]>();
  let settled = false;
  // `failure` is why the handshake gave up, or null once every awaited attach was admitted.
  const settleHandshake = (failure: string | null): void => {
    if (settled) {
      return;
    }
    settled = true;
    page.off("requestfinished", requestFinished);
    page.off("requestfailed", requestFailed);
    page.off("close", closeHandshake);
    pendingAttaches.clear();
    handshake.resolve(failure === null);
    if (failure !== null) {
      const unattached = awaitedRooms.filter((key) => !admittedRooms.has(key));
      const attaches =
        unattached.length > 0
          ? `Rooms that never attached: ${unattached.join(", ")}.`
          : `${admittedAttaches} of ${awaitAttaches} awaited attaches were admitted.`;
      served.reject(new Error(`The socket handshake failed before its frames were served: ${failure}. ${attaches}`));
    }
  };
  const closeHandshake = (): void => {
    settleHandshake("the page closed");
  };
  const requestFailed = (request: Request): void => {
    if (pendingAttaches.has(request)) {
      settleHandshake("an attach request failed");
    }
  };
  const requestFinished = (request: Request): void => {
    const decoded = pendingAttaches.get(request);
    if (decoded === undefined) {
      return;
    }
    pendingAttaches.delete(request);
    const isBatch = new URL(request.url()).searchParams.get("batch") === "1";
    const readAdmitted = async (): Promise<readonly StreamRoomRef[] | null> => {
      const response = await request.response();
      if (response === null || !response.ok()) {
        return null;
      }
      const body: unknown = await response.json();
      return admittedRefs(body, isBatch, decoded);
    };
    void readAdmitted().then(
      (refs) => {
        if (refs === null) {
          settleHandshake("an attach response was not a success");
          return;
        }
        // A refused entry admits nothing and leaves the handshake open, so a later attach for its room can still join.
        admittedAttaches += refs.length;
        for (const ref of refs) {
          admittedRooms.add(roomKey(ref));
        }
        if (admittedAttaches >= awaitAttaches && awaitedRooms.every((key) => admittedRooms.has(key))) {
          settleHandshake(null);
        }
      },
      () => {
        settleHandshake("an attach response could not be read");
      },
    );
  };
  if (awaitAttaches > 0 || awaitedRooms.length > 0) {
    page.on("requestfinished", requestFinished);
    page.on("requestfailed", requestFailed);
    page.once("close", closeHandshake);
  } else {
    settleHandshake(null);
  }

  const awaitSuccessfulAttaches = async (route: Route): Promise<boolean> => {
    const success = await handshake.promise;
    if (!(success || page.isClosed())) {
      await route.abort("failed");
    }
    return success;
  };

  // A connection's frames are taken once, so a connection the page gave up on (the first socket of a remounted
  // subscription) must hand its supplier an aborted signal and serve nothing; otherwise it takes the frames the live
  // connection beside it is owed, into a request nobody reads. Its route is still answered, with an abort, because an
  // unanswered route holds `unrouteAll({ behavior: "wait" })` open.
  const fulfillSocket = async (route: Route, clean: boolean, gone: AbortSignal): Promise<void> => {
    const stop = new AbortController();
    const closed = (): void => stop.abort();
    page.once("close", closed);
    gone.addEventListener("abort", closed, { once: true });
    // A supplier only releases its producer on abort and may never settle after it, so the handler stops waiting
    // there: a handler left pending would hold `unrouteAll({ behavior: "wait" })` open.
    const ended = new Promise<null>((resolve) => {
      stop.signal.addEventListener("abort", () => resolve(null), { once: true });
    });
    try {
      const supplied = typeof frames === "function" ? await Promise.race([frames(stop.signal), ended]) : frames;
      if (page.isClosed()) {
        return;
      }
      if (supplied === null || gone.aborted) {
        await route.abort("aborted");
        return;
      }
      await route.fulfill({
        status: 200,
        headers: { "content-type": "text/event-stream", "cache-control": "no-cache" },
        body: socketBody(
          [
            {
              channel: "control",
              type: "serverReady",
              serverInstanceId: serverInstanceIds[Math.min(connects - 1, serverInstanceIds.length - 1)] ?? DEFAULT_SERVER_INSTANCE_ID,
            },
            ...supplied,
          ],
          clean,
        ),
      });
      served.resolve();
    } finally {
      stop.abort();
      page.off("close", closed);
      gone.removeEventListener("abort", closed);
    }
  };

  // Aborts once the page gives up on `request`, until disposed.
  const watchAbandoned = (request: Request): { readonly signal: AbortSignal } & Disposable => {
    const abandoned = new AbortController();
    const failed = (failure: Request): void => {
      if (failure === request) {
        abandoned.abort();
      }
    };
    page.on("requestfailed", failed);
    return { signal: abandoned.signal, [Symbol.dispose]: (): void => void page.off("requestfailed", failed) };
  };

  await page.route("**/api/trpc/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());

    // The SOCKET is ONE procedure — `stream.connect` (packages/client/src/data/bus/use-orb-socket.ts's
    // `trpc.stream.connect.subscriptionOptions`). Matching on the accept header alone would make this
    // stub answer EVERY tRPC subscription in the CT, `chat.impersonateStream` included: a story that opens
    // both would get socket frames on its impersonation stream. A non-socket stream falls through.
    if ((req.headers()["accept"] ?? "").includes("text/event-stream") && isOrbSocketRequest(req)) {
      connects += 1;
      using gone = watchAbandoned(req);
      // The handshake: hold the stream open until the rooms this script targets have attached. A route
      // handler is async, so "not answering yet" IS a live stream from the client's point of view.
      if (!(await awaitSuccessfulAttaches(route))) {
        return;
      }
      if (gone.signal.aborted) {
        await route.abort("aborted");
        return;
      }
      // Dropped connections omit `return` → EOF → the link reconnects under the scripted process identity.
      const clean = closeStream && connects > dropConnectionCount;
      await fulfillSocket(route, clean, gone.signal);
      return;
    }

    const requestAttaches = decodeStreamAttaches(req, url, "attach");
    attached.push(...requestAttaches.map(({ request }) => request));
    detached.push(...decodeStreamAttaches(req, url, "detach").map(({ request }) => request));
    if (!settled && requestAttaches.length > 0) {
      pendingAttaches.set(req, requestAttaches);
    }
    await route.fallback();
  });

  return {
    connects: (): number => connects,
    attaches: (): readonly StreamRoomRef[] => roomRefs(attached),
    attachRequests: (): readonly AttachRequest[] => [...attached],
    detaches: (): readonly StreamRoomRef[] => roomRefs(detached),
    // The ONE routing key, straight from the contract — a hand-rolled projection here would drift the moment
    // a channel is keyed by something other than a chatId (the `workloads` room, S5, is keyed by workloadId).
    attachedChannels: (): readonly string[] => roomRefs(attached).map(roomKey),
    served: (): Promise<void> => served.promise,
  };
}
