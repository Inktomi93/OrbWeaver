// The tRPC wiring (UI-Arch §2.1 `data/`): the typed client + the React context + the options
// proxy. The proxy IS the queryKey/queryFn factory — every read key in the app is
// `trpc.<router>.<proc>.queryOptions(...)`/`.queryKey(...)` (the `no-restricted-syntax` selector in `eslint.config.ts`);
// hand-written key arrays are banned. `AppRouter` resolves the server's generated declaration surface,
// not server implementation; dependency-cruiser rejects other backend type edges and every runtime edge
// (policy `client-backend-types-only-through-trpc`, policy `client-no-backend-runtime`).

import { CSRF_HEADER } from "@orb/contracts/identity";
import { TRPC_BATCH_MAX_ITEMS, TRPC_BATCH_MAX_URL_LENGTH } from "@orb/contracts/rpc";
import { isPlainObject } from "@orb/kit/guards";
import type { ChatId } from "@orb/kit/ids";
import type { AppRouter } from "@orb/server";
import type { DataTag, QueryClient, UnusedSkipTokenOptions } from "@tanstack/react-query";
import type { HTTPLinkOptions, TRPCClient, TRPCClientErrorLike } from "@trpc/client";
import { createTRPCClient, httpBatchLink, httpLink, httpSubscriptionLink, loggerLink, routerType, splitLink } from "@trpc/client";
import type { inferInput, inferOutput, TRPCOptionsProxy, TRPCQueryKey, TRPCQueryOptionsResult } from "@trpc/tanstack-react-query";
import { createTRPCContext, createTRPCOptionsProxy } from "@trpc/tanstack-react-query";
import { formatTrpcOp, IS_DEV, refusalOfAnswer } from "#lib";
import { PostEventSource } from "./stream/post-event-source.ts";

declare module "@trpc/client" {
  interface OperationContext {
    /** Send this operation alone instead of in a batch; {@link createTrpcClient} states which reads set it. */
    readonly skipBatch?: boolean;
  }
}

/** The one mount path (mirrors `entry/app.ts` TRPC_ENDPOINT). */
const TRPC_URL = "/api/trpc";

/** The typed options proxy — pass around as `Trpc`; it is the app-wide key factory. */
export type Trpc = TRPCOptionsProxy<AppRouter>;

/** The one wire-client type consumed by client composition. */
export type TrpcClient = TRPCClient<AppRouter>;

/**
 * The error a tRPC read/write hands up, over THIS router — the `TError` half of a `UseQueryResult`.
 *
 * It exists because the biome `useExplicitReturnType` rule and the real client type collide: a hook that
 * returns a tRPC query result must annotate its signature, and `UseQueryResult<T>` DEFAULTS `TError` to
 * `Error` — which `TRPCClientErrorLike` does not satisfy (it is an INTERFACE with no `name`; measured: tsc
 * TS2322).
 * So the alternative to this alias is every feature hook RE-SPELLING the router's error shape inline, which
 * §5.4 forbids. One home, derived off `AppRouter`.
 */
export type TrpcReadError = TRPCClientErrorLike<AppRouter>;

export const { TRPCProvider, useTRPC, useTRPCClient } = createTRPCContext<AppRouter>();

/** Whether a failed answer's JSON body is a tRPC envelope (`result` or `error`, alone or one per batched call), which the
 *  link reads itself. A proxy's JSON error page is not one. */
async function carriesTrpcEnvelope(response: Response): Promise<boolean> {
  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    // `Response.json()` rejects a body that is not JSON text with a `SyntaxError`; any other throw is a failed read.
    if (error instanceof SyntaxError) {
      return false;
    }
    throw error;
  }
  const isEnvelope = (entry: unknown): boolean => isPlainObject(entry) && ("result" in entry || "error" in entry);
  return Array.isArray(body) ? body.every(isEnvelope) : isEnvelope(body);
}

/** Refuse an answer that is not a tRPC answer with a {@link RequestRefusedError} of the kind its status names, instead of
 *  letting the batch link's JSON parse report `Unexpected token '<'` or "Unable to transform response from server". The
 *  tRPC mount answers JSON envelopes for every call it reads; what arrives otherwise is the mount's own bare refusal (an
 *  over-size body, a non-JSON content type, a blocked address) or a page from something in front of the app (a proxy or
 *  login redirect, in HTML or in a JSON error body of its own). The link wraps what this throws, so a caller reads the
 *  typed error with `requestRefusalOf`. */
const jsonOnlyFetch: NonNullable<Parameters<typeof httpBatchLink>[0]["fetch"]> = async (input, init) => {
  // The link's init type allows an explicit `undefined` signal; the DOM type (exactOptionalPropertyTypes) does not.
  const response = await fetch(input, init === undefined ? undefined : { ...init, signal: init.signal ?? null });
  const contentType = response.headers.get("content-type") ?? "";
  // A success is read by the link as it is; only a failed JSON answer is checked for being the app's own envelope.
  if (contentType.includes("json") && (response.ok || (await carriesTrpcEnvelope(response.clone())))) {
    return response;
  }
  throw refusalOfAnswer(response);
};

/**
 * The wire client. Two links behind a split: subscriptions ride SSE over a JSON POST
 * (`httpSubscriptionLink` with {@link PostEventSource}, because a relay that buffers GET bodies freezes a
 * native EventSource; cookies flow same-origin, and the server's auth gate exempts subscriptions from the
 * CSRF check by type, Tier-4 §7.1, though the POST carries the header anyway), everything else batches
 * over JSON POST with the custom CSRF header on EVERY request (`SameSite=Lax` + this header is the whole CSRF
 * story — the server gate 403s a cookie-authed mutation without it).
 *
 * The `[trpc]` console channel (the loggerLink) sits in the query/mutation branch ONLY — the
 * splitLink routes subscriptions AWAY from it BY DESIGN: their per-data-event lines (one per
 * streaming delta, hundreds per turn) would bury everything else, and StrictMode's dev
 * double-mount would double-log every chat-stream subscribe. Consequence: subscription ERRORS
 * never reach the console either — `useSubscription` `onError` surfaces (toast/reconnect) own
 * those. Enabled: every op in DEV; in PROD only error settlements log (via `formatTrpcOp`'s
 * console.error red-badge line). `colorMode:'css'` matches the formatter's `%c` styling.
 *
 * `httpBatchLink` — NOT `httpBatchStreamLink` — is a DELIBERATE, probed choice (2026-08-02), not
 * un-migrated legacy. The stream link's per-response flushing on mixed-speed batches is real, but it
 * costs two things on THIS stack:
 *   1. It silently kills `responseMeta`'s error visibility. The tRPC server's jsonl branch (11.23.0,
 *      the installed version) calls `initResponse({ …, errors: [] })` — hardcoded empty, because the head
 *      is flushed before any procedure resolves (`resolveResponse`, the
 *      `info.accept === "application/jsonl"` branch). Our
 *      `entry/app.ts` mounts `responseMeta: ({ errors }) => rateLimitResponseMeta(errors)`, so
 *      `Retry-After` + `X-RateLimit-Remaining` would stop being sent on EVERY rate-limited response —
 *      and a unit that calls `rateLimitResponseMeta` directly with a
 *      populated array, so the unit stays green while the wire header disappears.
 *   2. It breaks the whole CT data layer. The link sends `trpc-accept: application/jsonl` and feeds
 *      `res.body` to `jsonlStreamConsumer` with NO plain-JSON fallback on a 2xx; the CT network stub
 *      (`tests/support/node/route-trpc.ts`) fulfills a plain JSON array. Probed by swapping it in:
 *      every client CT that drives a query failed with "Stream closed before head was
 *      received", until the stub grows a jsonl producer.
 * Revisit only with both addressed; the CSRF header itself is fine (identical `headers` seam).
 *
 * A batch is one response written after its slowest call settles, so a fast read batched beside a slow one
 * waits for it. A read that gates a paint or an input therefore skips batching: an operation whose context carries
 * `skipBatch` ({@link RIDES_ALONE}) rides an `httpLink` built from the same options as the batch link, so it passes
 * the same server checks (the mount reads the method, content type and CSRF header per request, never the batch flag).
 * The room's reads are those reads: the roster ({@link roomRosterOptions}) draws the composer and must never wait
 * for the transcript, and the transcript ({@link roomTailOptions}, the anchored window) draws the rows and must
 * never wait for the composer's endpoint probes.
 */
export function createTrpcClient(url: string = TRPC_URL): TrpcClient {
  // One option set for both request links, so a header or fetch rule added here reaches the unbatched link too.
  const request = {
    url,
    methodOverride: "POST",
    fetch: jsonOnlyFetch,
    headers: () => ({ [CSRF_HEADER]: "1" }),
  } as const satisfies HTTPLinkOptions<AppRouter["_def"]["_config"]["$types"]>;
  return createTRPCClient({
    router: routerType<AppRouter>(),
    links: [
      splitLink({
        condition: (op) => op.type === "subscription",
        true: httpSubscriptionLink({
          url,
          // biome-ignore lint/style/useNamingConvention: `EventSource` is the option name `@trpc/client` defines.
          EventSource: PostEventSource,
          // Only the multiplexed feed replays; a new impersonation connection would generate again.
          eventSourceOptions: ({ op }) => ({ reconnect: op.path === "stream.connect" }),
        }),
        false: [
          loggerLink({
            enabled: (op) => IS_DEV || (op.direction === "down" && op.result instanceof Error),
            logger: formatTrpcOp,
            colorMode: "css",
          }),
          // Query inputs can exceed a URL ceiling; POST preserves them under the server's JSON-body cap.
          // TanStack Query owns read caching, and the mount already admits native method overrides.
          splitLink({
            condition: (op) => op.context.skipBatch === true,
            true: httpLink(request),
            false: httpBatchLink({ ...request, maxItems: TRPC_BATCH_MAX_ITEMS, maxURLLength: TRPC_BATCH_MAX_URL_LENGTH }),
          }),
        ],
      }),
    ],
  });
}

/**
 * The request options that send one read alone, never in a batch. The one home of the `skipBatch` context object:
 * every read that gates a surface's first paint spreads or passes this, so a batch's slowest call never holds it.
 */
export const RIDES_ALONE = { trpc: { context: { skipBatch: true } } } as const;

type RoomRoster = inferOutput<Trpc["chat"]["getChat"]>;
type RoomTail = inferOutput<Trpc["chat"]["listMessages"]>;
type Bindings = inferOutput<Trpc["connection"]["listBindings"]>;
type BindingsInput = inferInput<Trpc["connection"]["listBindings"]>;
type CorpusSearch = inferOutput<Trpc["search"]["search"]>;
type CorpusSearchInput = inferInput<Trpc["search"]["search"]>;
type ConnectionCatalog = inferOutput<Trpc["connection"]["catalogModels"]>;
type ConnectionCatalogInput = inferInput<Trpc["connection"]["catalogModels"]>;
type ChatCapability = inferOutput<Trpc["connection"]["resolveChatCapability"]>;
type ChatCapabilityInput = inferInput<Trpc["connection"]["resolveChatCapability"]>;

/** What a read's `queryOptions` returns, spelled once because `useExplicitReturnType` needs it on each helper. */
type AloneReadOptions<TData> = UnusedSkipTokenOptions<TData, TrpcReadError, TData, TRPCQueryKey> &
  TRPCQueryOptionsResult & { readonly queryKey: DataTag<TRPCQueryKey, TData, TrpcReadError> };

/**
 * The room's roster read (`chat.getChat`), the one spelling every reader and warmer of that key uses.
 *
 * @remarks
 * It rides alone, never batched, whichever reader starts the fetch: the room draws its composer from this read,
 * and a batch would hold it until the room's transcript read answers.
 */
export function roomRosterOptions(trpc: Trpc, input: { readonly chatId: ChatId }): AloneReadOptions<RoomRoster> {
  return trpc.chat.getChat.queryOptions(input, RIDES_ALONE);
}

/**
 * The room's transcript tail (`chat.listMessages` with no cursor), the one spelling every reader of that key uses.
 *
 * @remarks
 * It rides alone, whichever reader starts the fetch: the room's rows draw from this read, and the composer that
 * mounts beside it sends the chat engine's endpoint probe, which can leave in the same tick and which a batch
 * would make the rows wait for.
 */
export function roomTailOptions(trpc: Trpc, input: { readonly chatId: ChatId }): AloneReadOptions<RoomTail> {
  return trpc.chat.listMessages.queryOptions(input, RIDES_ALONE);
}

/**
 * The role bindings read (`connection.listBindings`), the one spelling every reader of that key uses; `input` names an
 * actor, and none reads the user's own bindings.
 *
 * @remarks
 * It rides alone, whichever reader starts the fetch: the server resolves each role to answer it, and a resolve warms
 * the row's provider facts, which dials a cold or down endpoint. The Connections group's other sections draw from
 * reads that leave in the same tick, and a batch would make them wait for that dial.
 */
export function connectionBindingsOptions(trpc: Trpc, input?: BindingsInput): AloneReadOptions<Bindings> {
  return trpc.connection.listBindings.queryOptions(input, RIDES_ALONE);
}

/**
 * The corpus search read (`search.search`), the one spelling every reader of that key uses.
 *
 * @remarks
 * It rides alone, whichever reader starts the fetch: a semantic query dials the embedder, and the Corpus panes beside
 * the results (a moment's transcript, a dossier, the finder) draw from reads that can leave in the same tick, which a
 * batch would make wait for that dial.
 */
export function corpusSearchOptions(trpc: Trpc, input: CorpusSearchInput): AloneReadOptions<CorpusSearch> {
  return trpc.search.search.queryOptions(input, RIDES_ALONE);
}

/**
 * The chat capability read (`connection.resolveChatCapability`), the one spelling every reader of that key uses; `input`
 * names a target, and none reads the chat role.
 *
 * @remarks
 * It rides alone, whichever reader starts the fetch: the resolve warms the bound row's provider facts, which dials a cold
 * or down endpoint. The preset editor, its readout and the room draw from reads that leave in the same tick, such as the
 * connection list and the effective preset, and a batch would make them wait for that dial.
 */
export function chatCapabilityOptions(trpc: Trpc, input?: ChatCapabilityInput): AloneReadOptions<ChatCapability> {
  return trpc.connection.resolveChatCapability.queryOptions(input, RIDES_ALONE);
}

/**
 * A connection's model list (`connection.catalogModels`), the one spelling every reader of that key uses.
 *
 * @remarks
 * It rides alone, whichever reader starts the fetch: the list dials the provider or the user's own server. The
 * connection editor paints its model picker from it, and an editor opened on its Advanced tier mounts the account
 * balance read in the same commit, which dials too; a batch would hold the picker for the slower dial.
 */
export function connectionCatalogOptions(trpc: Trpc, input: ConnectionCatalogInput): AloneReadOptions<ConnectionCatalog> {
  return trpc.connection.catalogModels.queryOptions(input, RIDES_ALONE);
}

/**
 * The non-hook options proxy — production always gets its `Trpc` via `useTRPC()` inside
 * `TRPCProvider`'s context (e.g. `useInvalidation`); this is the headless equivalent for node-lane
 * tests that build a `Trpc` outside a React render. Same return shape as
 * `useTRPC()`.
 */
export function createTrpcProxy(client: TrpcClient, queryClient: QueryClient): Trpc {
  return createTRPCOptionsProxy<AppRouter>({ client, queryClient });
}
