// Scoped network execution keeps all admission in the infra owner; only physical edges vary.

import type { TimerScheduler } from "@orb/kit/time";
import type { buildConnector } from "undici";
import type { Env } from "#foundation/env/record";
import type { Logger } from "#src/foundation/observability/contract/logging.ts";
import type { TraceRing } from "#src/foundation/observability/contract/tracing.ts";

export const ENDPOINT_ADMISSIONS = ["public", "admitted", "refused", "invalid"] as const;

export const ANY_HOST: unique symbol = Symbol("safeFetch.ANY_HOST");

export const EGRESS_BLOCK_REASONS = [
  "scheme",
  "credentials",
  "host-not-allowed",
  "ip-literal",
  "private-address",
  "unresolvable",
  "too-many-redirects",
  "deadline",
  "content-type", // step 6: the terminal response's content-type is not in the allowlist
  "too-large", // the streamed body exceeded maxBytes (the decompression-bomb bound)
  "consumed", // the single-use bytes() reader was invoked twice
] as const;
export type EgressBlockReason = (typeof EGRESS_BLOCK_REASONS)[number];

/** The mark that opens every connect-time firewall refusal's message: the error the global dispatcher and a
 *  configured endpoint's connector hand back, which fetch carries as its `cause`. */
export const SSRF_BLOCKED = "SSRF_BLOCKED";

export interface SafeFetchOptions {
  /** REQUIRED. A host allowlist (exact "api.chub.ai" or a leading-dot suffix ".chub.ai" that matches
   *  any subdomain but NEVER the bare apex), checked case-insensitively at the start URL and on EVERY
   *  redirect hop; OR the {@link ANY_HOST} sentinel (the named no-allowlist escape for the
   *  provider-returned-URL / arbitrary-URL classes — IP denial still runs). */
  readonly allowedHosts: readonly string[] | typeof ANY_HOST;
  readonly method?: "GET" | "POST";
  /** Forwarded on same-origin hops; credential-class headers + the body are STRIPPED on any cross-origin
   *  redirect. */
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string | Uint8Array;
  /** Hard cap on response bytes read (post-decode — the cap IS the decompression-bomb bound). Default 5 MB. */
  readonly maxBytes?: number;
  /** Max redirect hops. Default 3. 0 = a redirect is an error. */
  readonly maxRedirects?: number;
  /** If set, the response content-type (major/minor, params ignored) must match one entry. */
  readonly allowedContentTypes?: readonly string[];
  /** Total request deadline (connect + headers + redirects). Default 15_000 ms — S5. */
  readonly deadlineMs?: number;
  /** Caller cancellation, composed with the deadline. */
  readonly signal: AbortSignal;
}

/** The guarded fetch signature a caller takes as an injected op; the composition root binds the scoped egress. */
export type SafeFetch = (url: string, options: SafeFetchOptions) => Promise<SafeFetchResult>;

export interface SafeFetchResult {
  /** Final response URL after safeFetch's validated redirect chain. Optional only for injected test doubles. */
  readonly url?: string;
  readonly status: number;
  readonly headers: Headers;
  /** Single-use capped reader (throws on reuse; throws the moment maxBytes is exceeded). Reading fully
   *  releases the socket + closes the pinned Agent — a caller that reads never needs {@link dispose}. */
  readonly bytes: () => Promise<Uint8Array>;
  /** Release the response WITHOUT reading it — cancels the body (socket back to the pool) and destroys the
   *  pinned per-request Agent. Idempotent + no-op once `bytes()` has run. Every early-return/abandon path
   *  (a non-2xx status the caller drops, a throw before reading) calls this (`res.dispose?.()`) so an
   *  upstream failure storm can't leak Agents until the deadline timer fires. OPTIONAL because only the real
   *  network-backed result carries an Agent/socket to release; a test stub has nothing to dispose, so a
   *  `dispose?.()` call is a correct no-op there rather than forcing every fake to stub it. */
  readonly dispose?: () => void;
}

export interface PinnedDownloadLimits {
  readonly allowedHosts: readonly string[];
  readonly maxBytes: number;
  readonly deadlineMs: number;
  /** The caller's cancel: it ends the download on the wire, beside the deadline. */
  readonly signal: AbortSignal;
}

export type EgressResolver = (host: string) => Promise<readonly string[]>;

/** One boot warning for an `EGRESS_ALLOWLIST` entry: `admits-nothing` for one no request host can equal, `trailing-dot`
 *  for a name that matches only a URL spelling the host with that dot. */
export interface EgressAllowlistWarning {
  /** The entry as written, with URL userinfo cut; a fixed placeholder when a credential cannot be ruled out. */
  readonly entry: string;
  /** 1-based, among the list's non-empty entries, so a placeholder still says which entry it is. */
  readonly position: number;
  readonly reason: "admits-nothing" | "trailing-dot";
  readonly text: string;
}

export interface ScopedEgressOptions {
  /** The physical request; a composition root passes `systemFetch`, a test passes a scripted one. */
  readonly fetch: typeof fetch;
  /** Every hostname this egress admits or dials resolves here; a composition root passes `systemResolver`. */
  readonly resolver: EgressResolver;
  /** The physical dial: every connector this egress builds comes from here, so a script replaces the socket and receives the firewall's lookup and must dial only what it returns. */
  readonly buildConnector: typeof buildConnector;
  readonly timers: TimerScheduler;
  /** The parsed env record: `EGRESS_FIREWALL`, `TRUSTED_PRIVATE_RANGES` and the env egress belt. The belt is each
   *  `EGRESS_ALLOWLIST` entry, a bare host that admits every port or a `host:port` that admits only that port, plus
   *  the OIDC issuer and `FORWARD_AUTH_JWKS` URLs, each of which adds only its own port to its host. A host the
   *  allowlist writes both ways admits only its ports. */
  readonly env: Env;
  /** The root's logger every egress line falls back to outside a request. */
  readonly log: Logger;
  /** The root's trace ring a supervised egress cleanup seals into; `null` where no debug surface reads one. */
  readonly traces: TraceRing | null;
}

export interface ScopedEgress extends AsyncDisposable {
  readonly cancel: () => void;
  /** Replace the private-endpoint allowlist. An entry is a host, an IP address or a CIDR range; a host or an address
   *  may add `:port` to admit only that port, and one without a port admits every port. A host written both ways
   *  admits only its ports. */
  readonly publishPrivateEndpointAllowlist: (entries: readonly string[]) => void;
  readonly resolvedEndpointAdmission: (baseUrl: string) => Promise<(typeof ENDPOINT_ADMISSIONS)[number]>;
  /** Whether the server a base URL names is on this machine or a private network: loopback, a private range, link-local
   *  or a `TRUSTED_PRIVATE_RANGES` block, judged on the literal or on the addresses the resolver answers for a name. A
   *  name the private-endpoint allowlist or the env belt admits by name at that port is local with no lookup; any other
   *  name that does not resolve is not local, and any other resolver fault rejects. It admits nothing. */
  readonly localEndpoint: (baseUrl: string) => Promise<boolean>;
  readonly safeFetch: (url: string | URL, options: SafeFetchOptions) => Promise<SafeFetchResult>;
  readonly fetchImageBytes: (url: string, signal: AbortSignal, maxBytes?: number) => Promise<Uint8Array | null>;
  readonly fetchWebDocument: (url: string, signal: AbortSignal) => Promise<Uint8Array>;
  readonly fetchPluginBundle: (url: string, signal: AbortSignal) => Promise<Uint8Array>;
  readonly fetchPinnedDownload: (url: string, limits: PinnedDownloadLimits) => Promise<Response>;
  readonly configuredEndpointFetch: typeof fetch;
}
