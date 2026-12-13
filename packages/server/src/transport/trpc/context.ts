// The per-request tRPC Context the procedure ladder reads. Pure packaging: it carries the entry-built
// Principal, the constructed Services bundle, the injected rate-limit gate, and the per-request edge
// signals — no db, no header parsing, no identity resolution (those are entry's concerns; transport
// carries the result). Identity is resolved once at the seam into one immutable Principal; `auth` is
// `null` for an anonymous caller.

import type { RequestPrincipal } from "@orb/contracts/identity";
import type { SessionId } from "@orb/kit/ids";
import type { AdminService } from "#domain/admin";
import type { AssetsService } from "#domain/assets";
import type { AutomationService } from "#domain/automation";
import type { BuddyService } from "#domain/buddy";
import type { CharacterService } from "#domain/character";
import type { ChatService } from "#domain/chat";
import type { ConnectionService } from "#domain/connection";
import type { CredentialsService } from "#domain/credentials";
import type { DatabankService } from "#domain/databank";
import type { DiscoveryService } from "#domain/discovery";
import type { GalleryService } from "#domain/gallery";
import type { ImageryService } from "#domain/imagery";
import type { NotificationsService } from "#domain/notifications";
import type { PersonaService } from "#domain/persona";
import type { PluginService } from "#domain/plugin";
import type { PresetService } from "#domain/preset";
import type { RefineryService } from "#domain/refinery";
import type { RegexService } from "#domain/regex";
import type { RosterPresetService } from "#domain/roster-preset";
import type { RpgService } from "#domain/rpg";
import type { SearchService } from "#domain/search";
import type { SettingsService } from "#domain/settings";
import type { ShareService } from "#domain/share";
import type { StatsService } from "#domain/stats";
import type { TagService } from "#domain/tag";
import type { WordListsService } from "#domain/word-lists";
import type { WorkloadService } from "#domain/workloads";
import type { WorldInfoService } from "#domain/world-info";
import type { BugReportDiagnosticsRead, Logger, TraceRing } from "#foundation/observability";
import type { LiveBuses } from "./contract/live-buses.ts";
import type { PresenceRegistry } from "./presence-registry.ts";
import type { SocketRegistry } from "./stream/socket-registry.ts";

/**
 * The constructed domain services, wired with their db + cross-feature deps at the entry composition root
 * and handed to each request. A router reaches a domain only through its front-door service here — never
 * \@orb/db/infra/* directly. One key per domain front door.
 * @internal
 */
export interface Services {
  readonly admin: AdminService;
  readonly assets: AssetsService;
  readonly automation: AutomationService;
  readonly buddy: BuddyService;
  readonly character: CharacterService;
  readonly chat: ChatService;
  readonly connection: ConnectionService;
  readonly credentials: CredentialsService;
  readonly databank: DatabankService;
  readonly discovery: DiscoveryService;
  readonly gallery: GalleryService;
  readonly imagery: ImageryService;
  readonly notifications: NotificationsService;
  readonly persona: PersonaService;
  readonly plugin: PluginService;
  readonly preset: PresetService;
  readonly refinery: RefineryService;
  /** Saved parties (D61 B6) — owner-scoped library CRUD + `applyToChat`. */
  readonly rosterPreset: RosterPresetService;
  /** The rpg (lite-rpg) verb surface — carried for the W2 `rpg` router; no transport consumer until then. */
  readonly rpg: RpgService;
  readonly search: SearchService;
  readonly settings: SettingsService;
  /** The owner's in-app share: one relay, its state, and the live socket count. */
  readonly share: ShareService;
  readonly stats: StatsService;
  readonly tag: TagService;
  readonly workloads: WorkloadService;
  readonly regex: RegexService;
  readonly worldInfo: WorldInfoService;
  /** The Word lists library (D358). */
  readonly wordLists: WordListsService;
}

/** The inputs the rate-limit gate decides on. Which bucket is the injected implementation's concern;
 *  transport hands it the request facts and awaits its verdict.
 * @internal
 */
export interface RateLimitDecision {
  readonly path: string;
  readonly principal: RequestPrincipal | null;
  readonly clientIp: string | null;
}

/** The rate-limit gate — the injected middleware seam. `enforce` rejects with `DomainRateLimitError` when
 *  over cap (mapped to TOO_MANY_REQUESTS + Retry-After downstream).
 * @internal
 */
export interface RateLimitGate {
  readonly enforce: (decision: RateLimitDecision) => Promise<void>;
}

// Context stays fully typed on the server; declaration emit excludes its server-only closure. The internal-visibility tags
// in this file are read by `stripInternal` in `packages/server/tsconfig.router.json`, which keeps the domain services and
// their foundation types out of the client's program; knip calls these tags unused because it does not read that config.
// This comment must not spell the tag itself: the emitter reads any leading comment, and would strip Context whole.
export interface Context {
  /** @internal */
  readonly logger: Logger;
  /** The root's trace ring the socket's supervised room pumps seal into.
   * @internal
   */
  readonly traces: TraceRing;
  /** @internal */
  readonly liveBuses: LiveBuses;
  /** @internal */
  readonly auth: RequestPrincipal | null;
  /**
   * WHICH cookie session authenticated this request — `null` for every other admission arm (the owner
   * fallback, forward-header/JWT SSO) and for an anonymous caller. Carried BESIDE the Principal, never on it:
   * D135 keeps the Principal to the verdict `users` owns, and a session is a per-connection fact, not a role.
   *
   * ONE consumer, deliberately: `stream.connect` stamps it on the socket cell so a LOGOUT can evict exactly
   * that device's sockets (W7a/F4). No procedure authorizes on it — authorization is the Principal's.
   * @internal
   */
  readonly sessionId: SessionId | null;
  /** @internal */
  readonly services: Services;
  /** @internal */
  readonly rateLimit: RateLimitGate;
  /** The stream socket counts device liveness here, and releases when the stream ends.
   * @internal
   */
  readonly presence: PresenceRegistry;
  /** The multiplexed-socket cells (SSE-1) — one per tab, holding which rooms that tab wants across its own
   *  reconnects. Composed at entry (it owns the reap clock), read only by the `stream` router.
   * @internal
   */
  readonly sockets: SocketRegistry;
  /** Can ≥2 humans authenticate on this deployment? `multiHumanProcedure` refuses its surfaces with
   *  NOT_FOUND while false. Derived per-request (the local toggle is a runtime AppSetting).
   * @internal
   */
  readonly multiHumanCapable: boolean;
  /** @internal */
  readonly csrfHeaderPresent: boolean;
  /** @internal */
  readonly clientIp: string | null;
  /** The bug-report read bound to the root's env record (`createBugReportDiagnosticsRead`).
   * @internal
   */
  readonly bugReportDiagnostics: BugReportDiagnosticsRead;
  /** The root's identity the socket's `serverReady` frame publishes.
   * @internal
   */
  readonly serverInstanceId: string;
}

/** The composed graph's context factory: a request supplies these four facts; every other field is a handle of
 *  the graph, so each door that admits a caller reads the same handles.
 * @internal
 */
export type ContextForRequest = (request: RequestFacts) => Context;

interface RequestFacts {
  readonly auth: RequestPrincipal | null;
  readonly sessionId: SessionId | null;
  readonly csrfHeaderPresent: boolean;
  readonly clientIp: string | null;
}

/** Pure packaging — the typed seam entry/app.ts calls per request after the auth seam has resolved the
 *  Principal. No db, no header parsing, no identity resolution.
 * @internal
 */
export function createContext(parts: {
  readonly liveBuses: LiveBuses;
  readonly auth: RequestPrincipal | null;
  readonly sessionId: SessionId | null;
  readonly services: Services;
  readonly rateLimit: RateLimitGate;
  readonly presence: PresenceRegistry;
  readonly sockets: SocketRegistry;
  readonly multiHumanCapable: boolean;
  readonly csrfHeaderPresent: boolean;
  readonly clientIp: string | null;
  readonly bugReportDiagnostics: BugReportDiagnosticsRead;
  readonly serverInstanceId: string;
  readonly logger: Logger;
  readonly traces: TraceRing;
}): Context {
  return {
    logger: parts.logger,
    traces: parts.traces,
    liveBuses: parts.liveBuses,
    auth: parts.auth,
    sessionId: parts.sessionId,
    services: parts.services,
    rateLimit: parts.rateLimit,
    presence: parts.presence,
    sockets: parts.sockets,
    multiHumanCapable: parts.multiHumanCapable,
    csrfHeaderPresent: parts.csrfHeaderPresent,
    clientIp: parts.clientIp,
    bugReportDiagnostics: parts.bugReportDiagnostics,
    serverInstanceId: parts.serverInstanceId,
  };
}
