// The Hono application builder: assembles the HTTP edge (middleware order, tRPC mount, non-tRPC registrars,
// debug gate) from already-built deps. Owns no business logic and no boot protocol (see lifecycle.ts).
//
// Middleware order: ingress IP-allowlist runs first, then the Host allowlist, then the auth seam resolves the
// Principal EXACTLY ONCE per request onto the context — nothing downstream re-resolves identity.

import type { Principal } from "@orb/contracts/identity";
import type { PortabilityRegistry } from "@orb/contracts/portability";
import type { ImportCardScripts } from "@orb/contracts/regex";
import { TRPC_BATCH_MAX_ITEMS } from "@orb/contracts/rpc";
import { viewerRunsCardScripts } from "@orb/contracts/settings";
import { TRPC_BODY_LIMIT_HEADER, TRPC_BODY_MAX_BYTES } from "@orb/contracts/uploads";
import type { ImportWorldInfoPort } from "@orb/contracts/world-info";
import type { DatabaseHandle } from "@orb/db/wiring";
import type { WireCaptureControl } from "@orb/inference";
import { DomainRateLimitError } from "@orb/kit/errors";
import type { IdSource } from "@orb/kit/ids";
import type { Clock } from "@orb/kit/time";
import { MS_PER_SECOND } from "@orb/kit/time";
import { TRPCError } from "@trpc/server";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import type { ResponseMeta } from "@trpc/server/http";
import type { Context, MiddlewareHandler } from "hono";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { timing } from "hono/timing";
import type { ImportAssetPort } from "#domain/assets";
import type { ImportCharacterPort } from "#domain/character";
import type { ExportService } from "#domain/export";
import type { ExportCurrentCard, SettleImportMemory } from "#domain/import";
import type { SessionsService } from "#domain/sessions";
import { readGlobalSettings } from "#domain/settings";
import type { RelayController } from "#domain/share";
import type { Env } from "#foundation/env/record";
import { allowedHostsInput, resolveAllowedHosts } from "#foundation/env/record";
import type { AuditWiring, DebugRoutesOptions, Logger, MemoryRecallInspector, ObservabilityRings, RpgTraceInspector } from "#foundation/observability";
import { createRequestObservability, registerDebugRoutes, securityEvent } from "#foundation/observability";
import { versionIdentity } from "#foundation/version";
import type { AllowedHostsReader, AuthConfig } from "#infra/auth";
import { allowedHostsReader, createHostNotAllowedNotice, createPublicHttpMintNotice, hasCsrfHeader, ownerFallbackAllowed, requestTransport } from "#infra/auth";
import type { PhysicalPeerRead } from "#infra/network";
import { clientIp, createPhysicalPeerMiddleware, ipAllowlistMiddleware, parseAllowlist, peerIp } from "#infra/network";
import type { LiveBuses } from "#transport/trpc";
import type { ContextForRequest, Services, SocketRegistry } from "../transport/trpc/index.ts";
import { appRouter } from "../transport/trpc/index.ts";
import type { AuthSeam } from "./auth/index.ts";
import { createMultiHumanCapability, readSessionCookie } from "./auth/index.ts";
import type {
  AuthMetaDeps,
  AuthSessionsPort,
  BlobAssetsPort,
  BlobCasPort,
  CardFrameDeps,
  FirstRunRouteDeps,
  HealthzDeps,
  OidcRoutesDeps,
  PrincipalEnv,
  SignupRouteDeps,
  UploadAssetsPort,
} from "./http/index.ts";
import {
  hostAllowlist,
  normalizeThrownErrors,
  registerAuthMeta,
  registerAuthRoutes,
  registerBlob,
  registerCardFrame,
  registerExport,
  registerHealthz,
  registerImportBundle,
  registerImportChat,
  registerImportTree,
  registerImportTreeZip,
  registerJoin,
  registerPluginBundle,
  registerPluginFrame,
  registerPluginUi,
  registerSpa,
  registerUpload,
  resolveSpaDistDir,
  securityHeaders,
  serializeSessionCookie,
} from "./http/index.ts";
import { isApiPath } from "./http/spa.ts";

const TRPC_ENDPOINT = "/api/trpc";
const TRPC_MOUNT = "/api/trpc/*";
const NOT_FOUND = 404;
const PAYLOAD_TOO_LARGE = 413;
const UNSUPPORTED_MEDIA_TYPE = 415;

// The ONE content-type a tRPC mutation may carry, and the bound on how much of a rejected one reaches the
// log ring (the header is attacker-controlled and header-size-bounded, not length-bounded by us).
const TRPC_JSON_MEDIA_TYPE = "application/json";
const REJECTED_CONTENT_TYPE_LOG_CHARS = 64;

/**
 * Does this request select tRPC's JSON content-type handler? A media-type PREFIX test, mirroring
 * `jsonContentTypeHandler.isMatch` in `@trpc/server`'s `resolveResponse` verbatim — the belt's accept-set
 * must be exactly the set that reaches the JSON parser, or it would refuse a legal `; charset=utf-8` the
 * handler would have parsed. Lowercased first, which can only make the belt STRICTER than tRPC's
 * case-sensitive matcher: a mixed-case `Multipart/Form-Data` is refused here and matches no tRPC handler
 * either, while a mixed-case `Application/JSON` passes the belt and then meets tRPC's own 415.
 */
function selectsTrpcJsonHandler(contentType: string | undefined): boolean {
  return contentType?.toLowerCase().startsWith(TRPC_JSON_MEDIA_TYPE) === true;
}

/**
 * THE CSRF CONTENT-TYPE BELT (Spine-Identity-and-Auth invariant 9). A tRPC mutation is POST-only
 * (`TYPE_ACCEPTED_METHOD_MAP`, and the `allowMethodOverride` map keeps it so), and `@trpc/server` 11.23's
 * `getContentTypeHandler` accepts THREE content-types — `application/json`, `multipart/form-data` and
 * `application/octet-stream` — dispatching the latter two as `type:"mutation"`. `multipart/form-data` is
 * CORS-SIMPLE: an ordinary cross-site `<form>` POST reaches this mount with no preflight and no CORS grant
 * at all. The tRPC auth gate keys its CSRF check on `via === "cookie"` (`transport/trpc/trpc.ts`) and
 * deliberately exempts the loopback-owner `fallback` arm so the un-cookied dev tooling keeps working — so
 * wherever `AUTH_FALLBACK=owner` is live (every `single-user` box, every dev stack, any break-glass
 * session) a page in the box's own browser could drive an input-less destructive mutation AS THE OWNER.
 * Proven behaviorally before this belt existed: `tag.pruneUnusedTags` ran and returned 200.
 *
 * Refusing here rather than widening that gate to `via !== "header"` is deliberate: this closes multipart
 * AND octet-stream on EVERY via arm at once, and it keeps the un-cookied loopback tooling (curl harvests,
 * `multi-user-seed`) working — it already sends JSON without an `x-orb-csrf` header. What the tRPC gate
 * then rests on is one physics claim, stated so it can be re-checked: `application/json` is NOT a
 * CORS-simple content-type, so a cross-site page cannot make the browser send one without a preflight this
 * app never answers (it mounts no CORS middleware).
 *
 * GET passes this belt — it carries no content-type, and tRPC's method map admits GET for queries and
 * subscriptions only; {@link refuseHeaderlessOutsidePost} covers it. The mount's `allowMethodOverride` admits a query or subscription over POST too, which
 * is why this belt, not the method, is what bounds a POST to `application/json`. A bare 415 with no body mirrors the body-limit belt: no legitimate client reaches it,
 * and the refusal still carries `X-Request-Id` (observability is mounted above this — and it
 * stamps the id on `c.res.headers` AFTER `next()`, so the header rides EVERY response through this mount,
 * including the tRPC handler's own Response objects, not just the context-built refusals like this one).
 */
function trpcJsonOnly(logger: Logger): MiddlewareHandler {
  return (c, next) => {
    const contentType = c.req.header("content-type");
    if (c.req.method !== "POST" || selectsTrpcJsonHandler(contentType)) {
      return next();
    }
    securityEvent(
      "trpc_content_type_rejected",
      { contentType: contentType?.slice(0, REJECTED_CONTENT_TYPE_LOG_CHARS) ?? null, path: c.req.path },
      "security: tRPC POST rejected — content-type is not application/json",
      logger,
    );
    return Promise.resolve(c.body(null, UNSUPPORTED_MEDIA_TYPE));
  };
}

/**
 * THE OUTSIDE-POST CSRF CHECK (Spine-Identity-and-Auth invariant 9). Over POST a tRPC request rides the content-type
 * belt above. A GET carries no content type: a cross-site page can send one with no custom header (an `<img>`, a
 * top-level navigation that carries the `SameSite=Lax` cookie), and the loopback owner fallback admits it as the
 * owner. So every tRPC request outside POST, query or subscription, must carry the CSRF header, which a cross-site
 * page cannot send without a preflight this app never answers. One rule for every procedure, on every credential
 * path, so a query that writes is covered too; a query still must not write. The refusal is the tRPC `FORBIDDEN` a
 * header-less cookie mutation gets, raised before any procedure resolves.
 */
function refuseHeaderlessOutsidePost(request: { readonly method: string; readonly headers: Headers; readonly path: string }, logger: Logger): void {
  if (request.method === "POST" || hasCsrfHeader(request.headers)) {
    return;
  }
  securityEvent(
    "trpc_outside_post_csrf_rejected",
    { method: request.method, path: request.path },
    "security: tRPC request outside POST rejected — no CSRF header",
    logger,
  );
  throw new TRPCError({ code: "FORBIDDEN", message: "A tRPC request outside POST needs the CSRF header" });
}

// The tRPC `responseMeta` hook: on a TOO_MANY_REQUESTS response, surface the throttle hint from the
// `DomainRateLimitError` cause chain (the limiter/gate's only rate-limit throw) as `Retry-After` (seconds,
// ceil of `msBeforeNext`) and `X-RateLimit-Remaining`, so clients back off cleanly instead of hammering.
// The classifier (`transport/trpc/error-mapping.ts`) preserves the `DomainRateLimitError` as the mapped
// `TRPCError.cause`, so the numbers are one deref away.
function rateLimitResponseMeta(errors: readonly TRPCError[]): ResponseMeta {
  for (const err of errors) {
    if (err.code !== "TOO_MANY_REQUESTS") {
      continue;
    }
    const cause = err.cause;
    if (!(cause instanceof DomainRateLimitError)) {
      continue;
    }
    const headers: Record<string, string> = {};
    if (cause.msBeforeNext !== undefined) {
      headers["Retry-After"] = String(Math.max(1, Math.ceil(cause.msBeforeNext / MS_PER_SECOND)));
    }
    if (cause.remainingPoints !== undefined) {
      headers["X-RateLimit-Remaining"] = String(cause.remainingPoints);
    }
    if (Object.keys(headers).length > 0) {
      return { headers };
    }
  }
  return {};
}

/**
 * Everything `createApp` needs, all built upstream by `lifecycle.ts`.
 */
export interface AppDeps {
  readonly logger: Logger;
  /** The root's rings: the request middleware records into them and the debug routes read them. */
  readonly rings: ObservabilityRings;
  /** The root's suppressed audit failures the db stats probe reports. */
  readonly auditFailures: AuditWiring["failures"];
  /** The parsed env record (`createProcessSeams`, or a test root's own parse): the IP and Host allowlists, the trusted
   *  hops, the debug token, the client bundle and the build posture this app reads. */
  readonly env: Env;
  /** The environment the debug surface's bug-report `git` child starts with. */
  readonly childProcessEnv: DebugRoutesOptions["childProcessEnv"];
  readonly physicalPeer?: PhysicalPeerRead;
  readonly liveBuses: LiveBuses;
  /** Hears each turn that ends in a room, as the room's id only (`ServicesResult.onChatTurnEnded`). */
  readonly onChatTurnEnded: CardFrameDeps["onTurnEnded"];
  /** Chat's present-seat read (`ServicesResult.chatRpgOps.getMembership`). */
  readonly chatMembership: CardFrameDeps["participants"]["getMembership"];
  readonly importStagingDir: string;
  readonly authConfig: Pick<AuthConfig, "mode" | "defaultHandle">;
  readonly multiHumanCapable?: ReturnType<typeof createMultiHumanCapability>;
  readonly now: Clock;
  /** The root's opaque nonce, for the staging names the import routes mint. */
  readonly newOpaqueId: IdSource["uuid"];
  readonly db: DatabaseHandle;
  readonly seam: AuthSeam;
  readonly services: Services;
  /** The composed graph's tRPC context; the mount supplies only the request's own facts. */
  readonly trpcContext: ContextForRequest;
  /** The multiplexed-socket cells (SSE-1) — read by the `stream` router and the /api/_debug counter. */
  readonly sockets: SocketRegistry;
  /** The rpg flight recorder's read half, present ONLY when tracing is enabled (`RPG_TRACE=on` in the
   *  record). Absent ⇒ `/api/_debug/rpg/traces` is not registered at all, which is the route's
   *  own contract: tracing off means the door does not exist rather than answering an empty ring. */
  readonly rpgTrace?: RpgTraceInspector;
  /** The memory-recall flight recorder's read half. Present in production compose (the recorder is
   *  built unconditionally); absent ⇒ `/api/_debug/memory/recalls` is not registered. */
  readonly memoryRecall?: MemoryRecallInspector;
  /** Compose's wire-capture decision (`WIRE_CAPTURE` in the record), published on `/api/_debug/wire/captures` and
   *  `/wire/outcomes` as `enabled` so `wire-tap captures` can tell "recorder off" (apparatus absent → exit 2) from
   *  "recorder on, no traffic" (an honest zero). */
  readonly wireCapture: boolean;
  /** The scoped capture's control, which `/api/_debug/wire/capture` arms; absent unless `WIRE_CAPTURE=scoped`. */
  readonly wireCaptureScope?: WireCaptureControl;

  /** The single assets handle serves the blob owner-gate, the upload `store` and the import avatar-store. */
  readonly assets: BlobAssetsPort & UploadAssetsPort & ImportAssetPort;
  readonly cas: BlobCasPort;
  readonly character: ImportCharacterPort;
  readonly portability: PortabilityRegistry;
  /** Closes a synchronous chat import's memory scope (the free segment pass + the offer's handle). */
  readonly settleImportMemory: SettleImportMemory;
  readonly importWorldInfo: ImportWorldInfoPort;
  /** The card regex-script lift the Characters import dialog's door threads, so no door drops a card's scripts. */
  readonly importCardScripts: ImportCardScripts;
  /** The import lookup's current-card step the card doors thread, so an exported card finds the row the app wrote (D290). */
  readonly exportCurrentCard: ExportCurrentCard;
  readonly exportService: ExportService;
  readonly sessions: AuthSessionsPort;
  readonly isShuttingDown: HealthzDeps["isShuttingDown"];
  readonly credentialsKeyOk: HealthzDeps["credentialsKeyOk"];
  /** Whether the process runs in a container (the record's `INSTALL_KIND`); picks the fix the Host refusal names. */
  readonly inContainer: boolean;
  /** The relay registry's read side (`createRelayHostRegistry`): the Host allowlist admits these names beside the env
   *  list. The app never writes it; the relay controller holds the write side. */
  readonly relayHosts: AllowedHostsReader;
  /** The share relay's state, served on `/api/auth/config`. */
  readonly shareState: RelayController["status"];
  /** Fire-and-forget: called after the Principal resolves; must never block the request. */
  readonly seedUserCharacters: (principal: Principal) => void;
  /** Present in local mode. */
  readonly authenticate?: SessionsService["authenticate"];
  /** B4 — present in local mode; registers the first-run owner-password setup route + drives the config flag. */
  readonly firstRun?: FirstRunRouteDeps;
  /** D259 — present in local mode; registers the signup-through-invite route (the app adds the capability). */
  readonly signup?: Omit<SignupRouteDeps, "multiHumanCapable">;
  /** B4 — present in local mode; the peer-scoped "owner needs a first-run password" read for /api/auth/config
   *  (gated on a loopback TCP peer and no relay tell, never the client `Host`). */
  readonly localFirstRun?: AuthMetaDeps["localFirstRun"];
  /** A8 — the human-facing IdP name for the login surface's "Continue with …" button (served on /api/auth/config). */
  readonly oidcProviderName: string;
  /** Present in oidc mode. */
  readonly oidc?: OidcRoutesDeps;
}

export function createApp(deps: AppDeps): Hono<PrincipalEnv> {
  const app = new Hono<PrincipalEnv>();
  const authMode = deps.authConfig.mode;
  const { observability, observabilityErrorHandler } = createRequestObservability(deps.logger, deps.rings, deps.now);
  // SECURITY: one list for every forwarded-header read below, so the client address, the Host check and the cookie
  // transport can never disagree about which peer is a trusted hop.
  const trustedProxies = deps.env.FORWARD_AUTH_TRUSTED_PROXIES;

  const multiHumanCapable = deps.multiHumanCapable ?? createMultiHumanCapability(authMode, () => deps.services.settings.getEffectiveConfig());
  // One live read for the sign-in page and the signed-out invite previews, which both keep login handles off the page.
  const discreetLogin = (): boolean => deps.services.settings.getEffectiveConfig().discreetLogin;

  // Hono's onError is the only hook for a handler that throws without returning a Response; without this
  // the request-root span would seal as "ok" and the error would bypass pino/`/api/_debug`.
  app.onError(observabilityErrorHandler);
  // An API client parses JSON; a bare text 404 on an /api miss reads as a parse failure there. Non-API misses keep Hono's default.
  app.notFound((c) => (isApiPath(c.req.path) ? c.json({ error: "Not found" }, NOT_FOUND) : c.text("404 Not Found", NOT_FOUND)));
  app.use("*", timing({ totalDescription: "Response preparation" }));

  // Captured before the security headers so an injected peer reader reaches their pre-`next()` read the way
  // the native socket fallback already does; production passes no reader, so its peer is unchanged.
  app.use("*", createPhysicalPeerMiddleware(deps.physicalPeer));

  // Security headers cover every response — including the allowlist 403 below. The CSP's
  // external-media allowance is read PER REQUEST off the live resolved config, so flipping the admin
  // "Block external media" setting changes the very next response's header (see security-headers.ts).
  const security = securityHeaders({
    dev: deps.env.NODE_ENV !== "production",
    allowExternalMedia: () => !deps.services.settings.getEffectiveConfig().forbidExternalMedia,
    trustedProxies,
  });
  app.use("*", security.middleware);

  // ONE RULE, MOUNTED ONCE PER POST-`next()` WRITER. hono's `compose()` hands `app.onError` only an
  // `err instanceof Error`, and it runs it at the frame that CAUGHT the throw — so every middleware OUTSIDE
  // that frame sees `next()` resolve and gets its post-`next()` write, and everything INSIDE has unwound.
  // A non-Error therefore has to be converted BELOW each middleware whose post-`next()` work must still
  // happen on a failure, and this app has exactly two such writers: `securityHeaders` (the CSP + sibling
  // headers) and `observability` (the `X-Request-Id` stamp + the request-ring record). Converting only above
  // the outer one would ship a policied 500 that no ring entry and no correlation handle describes.
  //
  // The middleware is transparent to an `Error` (same instance, no re-wrap), so the inner mount simply makes
  // the outer one a no-op for anything below it. The outer one still covers what sits BETWEEN them: the IP
  // allowlist and the principal-resolution middleware — the auth-infrastructure fault class.
  app.use("*", normalizeThrownErrors());

  const allowlist = parseAllowlist(deps.env.IP_ALLOWLIST);
  if (allowlist.length > 0) {
    app.use("*", ipAllowlistMiddleware(allowlist, trustedProxies));
  }

  // The DNS-rebinding guard, in every mode and with no off switch: it must run before the principal resolves,
  // because a rebound page arrives on the loopback socket the owner fallback admits (`infra/auth/host-allowlist.ts`).
  // The env names are resolved once; the relay registry's are read per request, since a relay reports its host after boot.
  app.use(
    "*",
    hostAllowlist({
      allowedHosts: allowedHostsReader(resolveAllowedHosts(allowedHostsInput(deps.env)), deps.relayHosts),
      inContainer: deps.inContainer,
      notice: createHostNotAllowedNotice(deps.now, deps.inContainer, deps.logger),
      trustedProxies,
    }),
  );

  // Resolve the ONE Principal per request + refresh a slid cookie session.
  app.use("*", async (c: Context<PrincipalEnv>, next) => {
    // The transport is resolved ONCE and handed to the seam, so the name the seam reads and the name the
    // slide re-issues under are the same by construction.
    const transport = requestTransport(c, trustedProxies);
    // The SAME reader the seam authenticates with (entry/auth/seam.ts): the slide may only re-issue the
    // exact token `sessions.validate` just accepted — a second copy here could write back a different value
    // and silently log the caller out on the next request.
    const token = readSessionCookie(c.req.raw.headers, transport);
    // Peer address feeds the forward-header trusted-proxy anti-spoof gate; omitted (fails closed) when absent.
    const peer = peerIp(c);
    const { principal, sessionId } = await deps.seam.resolvePrincipal(c.req.raw.headers, {
      ...(peer !== undefined ? { peerIp: peer } : {}),
      transport,
      onSessionSlide: (expiresAt: number): void => {
        if (token !== null) {
          c.header("Set-Cookie", serializeSessionCookie(token, transport, (expiresAt - deps.now()) / MS_PER_SECOND));
        }
      },
    });
    c.set("principal", principal);
    c.set("sessionId", sessionId);
    if (principal !== null) {
      deps.seedUserCharacters(principal);
    }
    await next();
  });

  // Mounted after auth so the request-user read at the end of this middleware sees the already-resolved
  // principal, without widening the span to include auth's own resolvePrincipal latency.
  app.use("*", observability);

  // The INNER half of the pair above: a non-Error thrown by a route or the tRPC mount is converted below
  // `observability`, so its post-`next()` stamp + ring record still run and the 500 is indistinguishable
  // from the `Error` one. (`observabilityErrorHandler`'s observed branch DELEGATES both to that post-`next()`
  // write — it does them itself only on the un-observed, above-the-scope branch.)
  app.use("*", normalizeThrownErrors());

  // The CSRF content-type belt — the whole WHY lives on `trpcJsonOnly` above. FIRST of the two mount belts,
  // so a refused non-JSON POST is never buffered at all.
  app.use(TRPC_MOUNT, trpcJsonOnly(deps.logger));

  // Cap tRPC JSON bodies before the handler buffers them. The cap sits above the largest text a procedure admits, so
  // each procedure's own input schema is the limit a person meets and this one only bounds a hostile body; binary rides
  // the upload and import routes with their own caps. Returns a bare 413 rather than throwing an HTTPException (which
  // the app's observability onError would flatten to a 500 — an ugly shape for a tRPC client). The 413 states the cap in
  // `TRPC_BODY_LIMIT_HEADER`, which is how the client tells it from a proxy's 413 and names a number only for this one.
  // Mirrors the upload/import routes' body-limit belt.
  app.use(
    TRPC_MOUNT,
    bodyLimit({ maxSize: TRPC_BODY_MAX_BYTES, onError: (c) => c.body(null, PAYLOAD_TOO_LARGE, { [TRPC_BODY_LIMIT_HEADER]: String(TRPC_BODY_MAX_BYTES) }) }),
  );

  app.all(TRPC_MOUNT, (c) =>
    fetchRequestHandler({
      endpoint: TRPC_ENDPOINT,
      req: c.req.raw,
      router: appRouter,
      maxBatchSize: TRPC_BATCH_MAX_ITEMS,
      createContext: () => {
        refuseHeaderlessOutsidePost({ method: c.req.method, headers: c.req.raw.headers, path: c.req.path }, deps.logger);
        return deps.trpcContext({
          auth: c.get("principal"),
          sessionId: c.get("sessionId"),
          csrfHeaderPresent: hasCsrfHeader(c.req.raw.headers),
          clientIp: clientIp(c, trustedProxies),
        });
      },
      responseMeta: ({ errors }) => rateLimitResponseMeta(errors),
      // Subscriptions avoid buffering relays; query inputs avoid URL ceilings. Mutations stay POST-only.
      allowMethodOverride: true,
    }),
  );

  registerHealthz(app, {
    isShuttingDown: deps.isShuttingDown,
    credentialsKeyOk: deps.credentialsKeyOk,
    isHarnessStack: () => deps.env.E2E_HARNESS === "on",
    version: versionIdentity,
    // ADR 0076: loopback-only on purpose, with no trusted-peer widening; the owner reads the version through
    // `settings.getVersion` from anywhere.
    identityVisible: (peer, headers) => ownerFallbackAllowed(peer, headers),
  });
  registerBlob(app, { logger: deps.logger, assets: deps.assets, cas: deps.cas });

  // The Tier-C guest-source doorway. It sits beside `blob` because it is the same
  // KIND of thing — an owner-gated byte read whose response TYPE is the security property — and unlike the
  // card-frame doorway below it does NOT carry its own CSP: it serves no document, only inert bytes, so the app
  // header set (including the `nosniff` this route also restates) is exactly right for it.
  registerPluginUi(app, { getUiBundle: (params) => deps.services.plugin.getUiBundle(params) });
  // The share download: the same owner-gated inert-bytes posture, serving the install unit a user shares.
  registerPluginBundle(app, { exportBundle: (params) => deps.services.plugin.exportBundle(params) });

  // The card-frame doorway. Its participant read IS the trust authority (a client selects a character, the
  // server decides that character's policy), and `allowExternalMedia` is the SAME live deployment ceiling
  // the app document CSP above is built from — one ceiling, now three consumers. The served document route goes
  // through the security headers' own-policy registrar, so the frame's own, tighter policy survives (see
  // security-headers.ts).
  registerCardFrame(app, {
    participants: { resolveAuthorRenderPolicy: (params) => deps.services.chat.resolveAuthorRenderPolicy(params), getMembership: deps.chatMembership },
    allowExternalMedia: () => !deps.services.settings.getEffectiveConfig().forbidExternalMedia,
    // The viewer's consent reads an unreadable settings blob as no (`viewerRunsCardScripts`).
    viewerRunsCardScripts: async (viewer) => viewerRunsCardScripts(await deps.services.settings.getUserSettings({ principal: viewer })),
    onTurnEnded: deps.onChatTurnEnded,
    now: deps.now,
    logger: deps.logger,
    registerOwnPolicyRoute: security.registerOwnPolicyRoute,
  });

  // The PLUGIN-frame doorway. Same substrate, one authority: the owner-scoped `getFrameBody` read,
  // which also re-checks the row's live `ui.frame` grant per mint. It takes NO deployment ceiling because its
  // policy has no variable axis — a plugin frame is always the media floor plus the `data:` door (the reasoning
  // is in `plugin-frame.ts`). Its document and asset routes go through the same registrar as the card frame's,
  // for the same mechanical reason: `secure-headers` would otherwise overwrite the frame's own policy.
  registerPluginFrame(app, {
    surfaces: {
      getFrameBody: (params) => deps.services.plugin.getFrameBody(params),
      getFrameAsset: (params) => deps.services.plugin.getFrameAsset(params),
    },
    now: deps.now,
    registerOwnPolicyRoute: security.registerOwnPolicyRoute,
  });

  registerUpload(app, {
    logger: deps.logger,
    assets: deps.assets,
    character: deps.character,
    tag: deps.services.tag,
    worldInfo: deps.importWorldInfo,
    importCardScripts: deps.importCardScripts,
    exportCurrentCard: deps.exportCurrentCard,
    databank: deps.services.databank,
    maxImageBytes: () => deps.services.settings.getEffectiveConfig().maxImageBytes,
    maxDatabankBytes: () => deps.services.settings.getEffectiveConfig().maxDatabankBytes,
  });
  registerExport(app, {
    logger: deps.logger,
    traces: deps.rings.traces,
    export: deps.exportService,
    registry: deps.portability,
    listPersonas: deps.services.persona.list,
    exportPersona: deps.services.persona.export,
  });
  registerImportBundle(app, {
    workloads: deps.services.workloads,
    stagingDir: deps.importStagingDir,
    newOpaqueId: deps.newOpaqueId,
  });
  registerImportChat(app, { registry: deps.portability, now: deps.now, settleImportMemory: deps.settleImportMemory });
  const importTreeDeps = {
    logger: deps.logger,
    workloads: deps.services.workloads,
    persona: deps.services.persona,
    registry: deps.portability,
    stagingDir: deps.importStagingDir,
    newOpaqueId: deps.newOpaqueId,
  };
  registerImportTree(app, importTreeDeps);
  registerImportTreeZip(app, importTreeDeps);
  registerAuthRoutes(app, {
    logger: deps.logger,
    emitUserEvent: deps.liveBuses.user.publishUserEvent,
    sessions: deps.sessions,
    // W7a — ending a session ends the streams it opened. The registry is transport's; the EDGE composes here,
    // because `domain/sessions` may not import transport (one-directional flow) and entry holds both halves.
    sockets: { evictSession: (sessionId) => deps.sockets.evictSession(sessionId), evictUser: (userId) => deps.sockets.evictUser(userId) },
    now: deps.now,
    db: deps.db,
    publicHttpMintNotice: createPublicHttpMintNotice(deps.now, deps.logger),
    resolveLoginLimit: () => deps.services.settings.getEffectiveConfig().rateLimits.login,
    discreetLogin,
    trustedProxies,
    ...(deps.authenticate !== undefined ? { authenticate: deps.authenticate } : {}),
    ...(deps.firstRun !== undefined ? { firstRun: deps.firstRun } : {}),
    ...(deps.signup !== undefined ? { signup: { ...deps.signup, multiHumanCapable } } : {}),
    ...(deps.oidc !== undefined ? { oidc: deps.oidc } : {}),
  });
  registerAuthMeta(app, {
    mode: authMode,
    defaultHandle: deps.authConfig.defaultHandle,
    oidcProviderName: deps.oidcProviderName,
    ...(deps.localFirstRun !== undefined ? { localFirstRun: deps.localFirstRun } : {}),
    discreetLogin,
    multiHumanCapable,
    maxImageBytes: () => deps.services.settings.getEffectiveConfig().maxImageBytes,
    maxDatabankBytes: () => deps.services.settings.getEffectiveConfig().maxDatabankBytes,
    // The SAME live read the CSP is built from (see securityHeaders above) — one deployment ceiling, two consumers.
    forbidExternalMedia: () => deps.services.settings.getEffectiveConfig().forbidExternalMedia,
    // The other floor axis, from the SAME effective config the compose-time roster resolver reads
    // (`entry/compose/chat.ts` resolveSeatDeco) — so a client-side preview and the server's own render
    // policy are derived from one value, never two guesses.
    defaultHtmlStep: () => deps.services.settings.getEffectiveConfig().defaultHtmlStep,
    share: deps.shareState,
    trustedProxies,
  });
  registerJoin(app, { multiHumanCapable });

  registerDebugRoutes(app, {
    log: deps.logger,
    rings: deps.rings,
    now: deps.now,
    auditFailures: deps.auditFailures,
    env: deps.env,
    childProcessEnv: deps.childProcessEnv,
    db: deps.db,
    appSettingRows: () => readGlobalSettings(deps.db),
    // The multiplexed-socket counter (SSE-1 §12) — the starvation regression pin. Injected as data because
    // foundation sits BELOW transport in the tier list and may not import it.
    sockets: { liveSocketCount: (userId) => deps.sockets.liveSocketCount(userId === undefined ? undefined : userId) },
    // The SAME live read every other consumer above uses — so the /config probes report the deployment tier
    // the server is actually running on, and a character on "Inherit default" resolves to a real
    // verdict instead of leaving the reader to infer what it inherits.
    effectiveConfig: () => deps.services.settings.getEffectiveConfig(),
    // Registered only when the recorder exists (tracing on) — spread, so an untraced boot passes the
    // key at all rather than an `undefined` the route's `!== undefined` check would still have to read.
    ...(deps.rpgTrace === undefined ? {} : { rpgTrace: deps.rpgTrace }),
    // The memory-recall ring. Same spread shape as rpgTrace, but the recorder is unconditional in
    // production compose — the `undefined` arm only fires for a hand-built app (a route/gate test).
    ...(deps.memoryRecall === undefined ? {} : { memoryRecall: deps.memoryRecall }),
    // The recorder-state publisher: compose's decision, never a second read of the knob.
    wireCaptureEnabled: (): boolean => deps.wireCapture,
    ...(deps.wireCaptureScope === undefined ? {} : { wireCaptureScope: deps.wireCaptureScope }),
    // The admin arm judges the ONE principal the auth middleware above already resolved for this request
    // (Spine-Identity-and-Auth invariant 2). It must never re-resolve: the peer-less second resolution this replaced could not
    // mint the loopback owner arm, so a single-user/dev box's only operator was refused at its own door
    //. `?? null` is the fail-closed read for a context this middleware never ran on.
    auth: {
      expectedToken: deps.env.DEBUG_TOKEN,
      adminAuth: { isAdmin: (c: Context): boolean => deps.seam.debugGateAdmits((c as Context<PrincipalEnv>).get("principal") ?? null, c.req.raw.headers) },
    },
  });

  // The SPA static-serve registers LAST — every route above wins by order; only unmatched non-/api GETs
  // reach the bundle/fallback. No bundle: prod boot-fatal (inside resolve), dev skipped (vite serves it).
  const spaDistDir = resolveSpaDistDir({ distDir: deps.env.CLIENT_DIST_DIR, prod: deps.env.NODE_ENV === "production", logger: deps.logger });
  if (spaDistDir !== null) {
    registerSpa(app, { distDir: spaDistDir });
  }

  return app;
}
