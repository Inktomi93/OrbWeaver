// The /api/_debug surface: observability's read side. The two-tier auth gate (admin-session
// short-circuit → DEBUG_TOKEN fallback), the route registrar, and the structural-injection port
// (`AdminAuthChecker`) whose impl entry/ supplies. Settings reads use their owner's
// injected operation; the remaining DB probes read downward.
//
// THIS GATE IS THE ENTIRE BOUNDARY for every route below. The probes are deliberately principal-BLIND
// whole-db reads (the admitted set is the box operator, so per-caller scoping would filter nothing — the
// exemption's home is the comment above `characterDetailRow` in `inspect/config.ts`) — they take ids from QUERY PARAMS, never from auth — so whatever
// this middleware admits reads the whole deployment. Two callers pass and nothing else: the `x-debug-token`
// operator secret, or the box OWNER through `AdminAuthChecker`, arriving by a session cookie, a verified
// forward-header JWT, or the loopback owner fallback where `resolveOwnerFallbackCredential` allows it
// (`AUTH_FALLBACK=owner`, a non-production build, no widened `AUTH_FALLBACK_TRUSTED_PEERS`). An un-credentialed caller must never
// pass in any AUTH_MODE, with or without a configured token; that invariant's enforcers are
// `tests/server/entry/debug-gate-admission.int.test.ts` and the e2e specs over `tests/e2e/support/debug-gate.ts`.
//
// A DELEGATED `admin` IS NOT ADMITTED: this is BOX-OPERATOR scope. The session arm's
// verdict (`entry/auth/seam.ts::debugGateAdmits`) asks `can(p,'owner',global)`, one rung narrower than every
// other privileged surface in the app — because these reads cross the membership plane the app's own owner
// cannot cross over tRPC, and `/wire/captures` in particular serves the literal assembled prompt of every
// user's turn (plus the model's reply bytes under `WIRE_CAPTURE_REPLY`). The port is still named
// `AdminAuthChecker`/`isAdmin` because it is a STRUCTURAL port foundation cannot type against a domain
// verdict; its contract below states the rule the impl must satisfy.

import { Buffer } from "node:buffer";
import { timingSafeEqual } from "node:crypto";
import process from "node:process";
import type { DeploymentRenderPolicy } from "@orb/contracts/chat";
import type {
  DebugErrorsResponse,
  RequestTracesResponse,
  RpgTracesResponse,
  WireCaptureScopeResponse,
  WireCapturesResponse,
  WireOutcomesResponse,
} from "@orb/contracts/debug";
import { WIRE_CAPTURE_SCOPE_ROUTES, WIRE_CAPTURES_ROUTE } from "@orb/contracts/debug";
import { userIdSchema } from "@orb/contracts/identity";
import { databaseForOwner } from "@orb/db/wiring-owner";
import type { ChatRunnerEvent } from "@orb/inference";
import type { BoundedRing } from "@orb/kit/bounded-ring";
import type { BugReportRecord } from "@orb/kit/bug-report";
import { resolveEvidenceWindow } from "@orb/kit/evidence-window";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { parseJsonText } from "@orb/kit/json";
import type { Context, Env, Hono, MiddlewareHandler, Next } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { diagnosticsPostureInput, diagnosticsPostureWarnings, resolveDiagnosticsPosture } from "#foundation/env/record";
import { versionIdentity } from "#foundation/version";
import { WIRE_CAPTURE_SCOPE_MAX_BODY_BYTES, wireCaptureArmInputSchema } from "#primitives/debug";
import type { DebugAuthOptions, DebugRoutesOptions } from "../contract/debug.ts";
import type { Logger } from "../contract/logging.ts";
import type { WireCaptureFilter, WireOutcome } from "../contract/wire-capture.ts";
import { securityEvent } from "../logger.ts";
import { requestRecordRow } from "../rings.ts";
import { mintBugReportId, readBuildIdentity, secretLiterals, snapshotServerEvidence, writeBugReport } from "./bug-report.ts";
import {
  automationFireRows,
  characterDetailRow,
  characterListSummaries,
  characterPolicySweep,
  chatConfigRow,
  chatListSummaries,
  embedStateReport,
  inspectChatState,
  integrityProbe,
  personaRows,
  pluginAssetRows,
  presetRows,
  rpgGameForChat,
  tableCounts,
  userSettingsRows,
} from "./inspect/index.ts";
import { ERROR_LEVEL, levelValue, parseLogRingLine, ringLineLevel } from "./log-ring-read.ts";
import { recentTurnOutcomes, recentWireCaptures } from "./wire-capture.ts";

const CHAT_ID = typeIdSchema(ID_PREFIX.chat);
const MAX_RING_READ = 2000;
const DEFAULT_LOG_LIMIT = 200;
const DEFAULT_LIST_LIMIT = 100;
/** The ONE content-type a debug POST may carry (see {@link debugPostJsonOnly}), and the bound on how
 *  much of a rejected one reaches the log ring — the header is attacker-controlled and only header-size
 *  bounded. Both mirror `entry/app.ts`'s tRPC belt, which is the same rule one mount over. */
const BUG_REPORT_MEDIA_TYPE = "application/json";
const REJECTED_CONTENT_TYPE_LOG_CHARS = 64;
/** Cap on the owner's typed note. Long enough for a paragraph of prose, short enough that a runaway paste
 *  cannot become the report. */
const BUG_REPORT_NOTE_MAX = 8000;
/** A day — beyond it the ask is not a window, and every ring in the process is shallower than that anyway. */
const BUG_REPORT_WINDOW_MAX_MINUTES = 1440;
const BYTES_PER_KIB = 1024;
const BYTES_PER_MIB = BYTES_PER_KIB * BYTES_PER_KIB;
const BUG_REPORT_MAX_BODY_MIB = 4;
/** The byte ceiling on the bug-report POST, enforced BEFORE `c.req.json()`. The `client` half is
 *  deliberately `z.unknown()` — the page owns its bundle shape — so no schema bounds its size, and without
 *  this the parse, the scrub and the on-disk artifact are all unbounded for anyone past the gate. 4 MiB is
 *  generous against the real bundle (capped rings: 128 flags, 64 bus events, 32 shifts, the console ring)
 *  and still finite. NOT an `@orb/contracts/uploads` cap: that catalog is the deployment's UPLOAD ceilings,
 *  served to the client; this is a debug-surface request bound, the sibling of `app.ts`'s tRPC body cap. */
const BUG_REPORT_MAX_BODY_BYTES = BUG_REPORT_MAX_BODY_MIB * BYTES_PER_MIB;

/** The bug-report POST body. `client` is deliberately `unknown`: the page owns its own bundle shape and this
 *  tier must not re-spell it (a field allowlist here would be a guess that goes stale silently). It is opaque
 *  data that gets value-scrubbed with everything else before the write. */
const bugReportInput = z
  .object({
    note: z.string().trim().min(1).max(BUG_REPORT_NOTE_MAX),
    /** The owner's "~N minutes ago", or null for "everything the rings still hold". */
    windowMinutes: z.number().positive().max(BUG_REPORT_WINDOW_MAX_MINUTES).nullable().default(null),
    client: z.unknown().optional(),
  })
  .strip();

/**
 * THE CSRF CONTENT-TYPE BELT on the writes this surface carries, the bug report and the capture scope (the CORS-simple CSRF class,
 * Spine-Identity-and-Auth invariant 9). `hono`'s `c.req.json()` is `text()` + `JSON.parse` and reads NO content-type, so without
 * this belt a `text/plain` POST carrying a JSON body ran the handler.
 *
 * WHY THAT IS A CSRF AND NOT A CURIOSITY. The gate above admits two credentials and one of them is
 * AMBIENT: an OWNER SESSION — `via:"cookie"` (the browser auto-attaches it) and, wherever
 * `AUTH_FALLBACK=owner` is live (every dev stack, which is exactly where this button exists), the loopback
 * owner `fallback` arm, whose "credential" is the socket the owner's own browser already speaks from. The
 * other, `x-debug-token`, is a custom header a cross-site page cannot set without a preflight and is
 * CSRF-immune by construction. `text/plain` / `multipart/form-data` / `application/x-www-form-urlencoded`
 * are the CORS-SIMPLE content-types: a page the owner visits can POST one at 127.0.0.1 with no preflight
 * and no CORS grant, and this route then WRITES — a durable artifact holding the process's flight
 * recorders plus up to 4 MiB of the caller's own `note`/`client` bytes, repeatable.
 *
 * WHY A CONTENT-TYPE BELT RATHER THAN AN `x-orb-csrf` REQUIREMENT. It is the rule `entry/app.ts`'s
 * `trpcJsonOnly` already chose for the identical shape one mount over, it refuses on EVERY arm at once,
 * and it needs nothing of any caller: the client already sends `application/json`
 * (`features/app-shell/lib/bug-report-capture.ts`) and so does every headless `x-debug-token` caller. The
 * physics it rests on, stated so it can be re-checked: `application/json` is NOT a CORS-simple
 * content-type and this app mounts no CORS middleware, so a cross-site page cannot make the browser send
 * one. A media-type PREFIX test, lowercased — a legal `; charset=utf-8` must still pass.
 *
 * The READ probes are deliberately untouched: they carry no body, and a cross-site page cannot read their
 * response.
 */
function debugPostJsonOnly(log: Logger): MiddlewareHandler {
  return (c, next) => {
    const contentType = c.req.header("content-type");
    if (contentType?.toLowerCase().startsWith(BUG_REPORT_MEDIA_TYPE) === true) {
      return next();
    }
    securityEvent(
      "debug_post_content_type_rejected",
      { contentType: contentType?.slice(0, REJECTED_CONTENT_TYPE_LOG_CHARS) ?? null },
      "security: an /api/_debug POST rejected — content-type is not application/json (a CORS-simple body is cross-site forgeable)",
      log,
    );
    return Promise.resolve(c.body(null, HTTP_STATUS.unsupportedMediaType));
  };
}

/** The POSTed body, or `null` when it was not JSON at all — which `safeParse` then reports as invalid. */
async function readJsonBody(c: Context): Promise<unknown> {
  return parseJsonText(await c.req.text()) ?? null;
}

function tokenMatches(provided: string | undefined, expected: string | undefined): boolean {
  if (expected === undefined || provided === undefined) {
    return false;
  }
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Floor fractions before they reach ring slices; values below one use the fallback.
function toDebugLimit(raw: string | undefined, fallback: number): number {
  const n = Math.floor(Number(raw ?? fallback));
  return Number.isFinite(n) && n > 0 ? Math.min(n, MAX_RING_READ) : fallback;
}

interface LogQuery {
  limit: number;
  minLevel: number;
  requestId: string | undefined;
  q: string | undefined;
}

/** Pure filter over the log ring — kept out of the route handler so the registrar stays simple. */
function collectLogs(ring: BoundedRing<string>, query: LogQuery): Record<string, unknown>[] {
  const logs: Record<string, unknown>[] = [];
  for (const line of ring.recent(MAX_RING_READ)) {
    if (query.q !== undefined && !line.includes(query.q)) {
      continue;
    }
    const record = parseLogRingLine(line);
    if (record === null) {
      continue;
    }
    if (ringLineLevel(record) < query.minLevel) {
      continue;
    }
    if (query.requestId !== undefined && record["requestId"] !== query.requestId) {
      continue;
    }
    logs.push(record);
    if (logs.length >= query.limit) {
      break;
    }
  }
  return logs;
}

function collectErrors(ring: BoundedRing<string>, limit: number): Record<string, unknown>[] {
  const errors: Record<string, unknown>[] = [];
  for (const line of ring.recent(MAX_RING_READ)) {
    const record = parseLogRingLine(line);
    if (record !== null && ringLineLevel(record) >= ERROR_LEVEL) {
      errors.push(record);
    }
    if (errors.length >= limit) {
      break;
    }
  }
  return errors;
}

/** The projection of one runner-event kind names every field that kind has, optional ones included. */
type RunnerEventRow<Kind extends ChatRunnerEvent["kind"]> = { readonly [Field in keyof Extract<ChatRunnerEvent, { readonly kind: Kind }>]-?: unknown };

/** One runner event, each field of each kind named, so a kind or field added to the event union must be added here to
 *  reach the route. TOTAL by `assertNever`: a new event kind fails `tsc` here until it is projected. */
function runnerEventRow(event: ChatRunnerEvent): ChatRunnerEvent {
  switch (event.kind) {
    case "compaction":
      return {
        kind: event.kind,
        at: event.at,
        trigger: event.trigger,
        preTokens: event.preTokens,
        postTokens: event.postTokens,
        durationMs: event.durationMs,
        preserved: event.preserved,
      } satisfies RunnerEventRow<"compaction">;
    case "api_retry":
      return {
        kind: event.kind,
        at: event.at,
        attempt: event.attempt,
        maxRetries: event.maxRetries,
        retryDelayMs: event.retryDelayMs,
        errorStatus: event.errorStatus,
      } satisfies RunnerEventRow<"api_retry">;
    case "rate_limit":
      return {
        kind: event.kind,
        at: event.at,
        status: event.status,
        rateLimitType: event.rateLimitType,
        resetsAt: event.resetsAt,
        utilization: event.utilization,
        isUsingOverage: event.isUsingOverage,
      } satisfies RunnerEventRow<"rate_limit">;
    case "status":
      return { kind: event.kind, at: event.at, status: event.status, compactResult: event.compactResult } satisfies RunnerEventRow<"status">;
    case "auth_status":
      return { kind: event.kind, at: event.at, isAuthenticating: event.isAuthenticating, error: event.error } satisfies RunnerEventRow<"auth_status">;
    case "model_downgrade":
      return { kind: event.kind, at: event.at, requested: event.requested, billed: event.billed } satisfies RunnerEventRow<"model_downgrade">;
    case "refusal":
      return {
        kind: event.kind,
        at: event.at,
        model: event.model,
        category: event.category,
        explanation: event.explanation,
        retried: event.retried,
        fallbackModel: event.fallbackModel,
      } satisfies RunnerEventRow<"refusal">;
    case "permission_leak":
      return { kind: event.kind, at: event.at, toolNames: event.toolNames } satisfies RunnerEventRow<"permission_leak">;
    default:
      return assertNeverRunnerEvent(event);
  }
}

function assertNeverRunnerEvent(event: never): never {
  throw new Error(`runnerEventRow: unhandled runner event ${JSON.stringify(event)}`);
}

/** One outcome row, each field named, so a field added to the ring must be added here to reach the route. */
function outcomeRow(outcome: WireOutcome): WireOutcome {
  const row = {
    chatId: outcome.chatId,
    buddyStep: outcome.buddyStep,
    at: outcome.at,
    model: outcome.model,
    disposition: outcome.disposition,
    finishReason: outcome.finishReason,
    tokensOut: outcome.tokensOut,
    maxOutputTokens: outcome.maxOutputTokens,
    modelCalls: outcome.modelCalls,
    stopReason: outcome.stopReason,
    terminalReason: outcome.terminalReason,
    contentChars: outcome.contentChars,
    reasoningChars: outcome.reasoningChars,
    reasoningEffort: outcome.reasoningEffort,
    toolCalls: outcome.toolCalls.map((call) => ({ name: call.name, args: call.args })),
    warnings: outcome.warnings.map((warning) => ({ code: warning.code, message: warning.message })),
    events: outcome.events.map(runnerEventRow),
  } satisfies { readonly [Field in keyof WireOutcome]-?: unknown };
  return row;
}

/** The refusal's ARM-NAMING half. A caller told only "an admin session or x-debug-token" cannot act: the
 *  owner's dev bug button reported exactly that for months while the session arm was the one refusing
 *. These name WHICH arm said no — and nothing about the principal, which an unauthenticated
 *  response has no business describing. */
const ADMIN_ARM_REFUSED = "the admin-session arm refused this request (/api/_debug is owner-only, and this request carries no owner session)";
const TOKEN_UNSET = "and DEBUG_TOKEN is not configured on this server";
const TOKEN_ABSENT = "and no x-debug-token header was sent";
const TOKEN_MISMATCH = "and the x-debug-token sent did not match";

/** One sentence naming every arm that refused. The admin clause is omitted when no checker is wired at all
 *  (a hand-built app / a headless-only deployment) — claiming an arm refused when it never ran would be a
 *  lie in the one field the caller acts on. */
function refusalReason(adminArmConsulted: boolean, tokenClause: string): string {
  return adminArmConsulted ? `${ADMIN_ARM_REFUSED}, ${tokenClause}` : tokenClause.replace(/^and /u, "");
}

// The one reading of the gate's token: the middleware compares against it and `/info` reports whether it is set.
function debugAuthConfigOf(opts: DebugAuthOptions | string | undefined): DebugAuthOptions {
  return typeof opts === "string" || opts === undefined ? { expectedToken: opts } : opts;
}

/** Factory — the middleware closes over the gate config. Order: admin-session short-circuit, then the
 *  token check. The query-param token form is intentionally absent (it leaked into proxy access logs). */
function createDebugAuthMiddleware(config: DebugAuthOptions): MiddlewareHandler {
  return async (c: Context, next: Next): ReturnType<MiddlewareHandler> => {
    const adminArmConsulted = config.adminAuth !== undefined;
    // A checker that throws fails the request with the app's error answer; only `true` opens the gate.
    if (config.adminAuth?.isAdmin(c) === true) {
      await next();
      return;
    }
    const provided = c.req.header("x-debug-token");
    if (config.expectedToken === undefined) {
      return c.json({ error: "debug API disabled — set DEBUG_TOKEN to enable", reason: refusalReason(adminArmConsulted, TOKEN_UNSET) }, HTTP_STATUS.notFound);
    }
    if (!tokenMatches(provided, config.expectedToken)) {
      return c.json(
        { error: "unauthorized", reason: refusalReason(adminArmConsulted, provided === undefined ? TOKEN_ABSENT : TOKEN_MISMATCH) },
        HTTP_STATUS.unauthorized,
      );
    }
    await next();
  };
}

/** Register the /api/_debug/* introspection routes on `app` behind the auth gate. */
export function registerDebugRoutes<E extends Env>(app: Hono<E>, options: DebugRoutesOptions): void {
  const {
    db: handle,
    appSettingRows,
    rpgTrace,
    memoryRecall,
    sockets,
    effectiveConfig,
    wireCaptureEnabled,
    wireCaptureScope,
    auth = options.env.DEBUG_TOKEN,
    log,
    rings,
    now,
  } = options;
  const db = handle === undefined ? undefined : databaseForOwner(handle);
  const authConfig = debugAuthConfigOf(auth);
  app.use("/api/_debug/*", createDebugAuthMiddleware(authConfig));

  app.get("/api/_debug/info", (c) => {
    // The DIAGNOSTICS POSTURE readout — the live twin of the boot report (`foundation/env/diagnostics.ts`).
    // It belongs on THIS probe because this is the surface the posture is ABOUT: an operator who can read
    // `/api/_debug` should be able to see, in one place, what reaching it is worth (retention), what bounds
    // who else can try (perimeter), and which standing item is still open (`warnings`). No secret value is
    // present — the resolver reduces the token to a boolean, and it is the gate's own token, not a re-read of env.
    // The recorders are the compose decisions the wire reads publish; an absent trace inspector means no route and no recorder.
    const diagnostics = resolveDiagnosticsPosture({
      ...diagnosticsPostureInput(options.env),
      debugToken: authConfig.expectedToken,
      wireCapture: wireCaptureEnabled() ? "on" : "off",
      rpgTrace: rpgTrace === undefined ? "off" : "on",
    });
    return c.json({
      // The WHOLE identity block, not a bare version string: an operator reading this probe is nearly always
      // asking "is this box running what I think it is", and the commit is the half that answers it.
      version: versionIdentity(),
      nodeEnv: options.env.NODE_ENV,
      pid: process.pid,
      uptimeSec: Math.round(process.uptime()),
      memory: process.memoryUsage(),
      providers: {
        openrouter: { configured: options.env.OPENROUTER_API_KEY !== undefined },
      },
      diagnostics: { ...diagnostics, warnings: diagnosticsPostureWarnings(diagnostics) },
    });
  });

  // THE BUG-REPORT CAPTURE — a WRITE on this surface, beside the capture scope below, and a route here that is not a
  // read. The owner's dev top-rail button POSTs its in-page bundle; this snapshots the server's own in-memory
  // flight recorders IN THE SAME TICK (they die on the next `node --watch` respawn — `bug-report.ts`'s header
  // states why that timing is the whole point), stamps the build identity, scrubs by value, and writes one
  // gitignored artifact pair. The gate above is its entire boundary, exactly as for every read below.
  //
  // THE WINDOW IS RESOLVED TWICE, ON PURPOSE. The page filtered its own rings against ITS clock and ships that
  // resolution inside `client`; this resolves the same ask against the SERVER's clock for the server's rings.
  // One shared resolution would silently attribute one machine's clock skew to the other's evidence.
  //
  // THE BYTE CAP RIDES THE ROUTE, not `entry/app.ts`: `client` is `z.unknown()`, so the schema
  // bounds nothing about its size and `readJsonBody` parses BEFORE validation — an uncapped POST is
  // unbounded buffering, parsing and artifact growth for anyone past the gate. Registered here so every
  // app that mounts this registrar carries it, and AFTER the gate middleware above so an un-credentialed
  // caller is still refused without reading a byte. The CSRF content-type belt sits AHEAD of that
  // cap for the same reason the tRPC mount orders its two belts that way: a forgeable POST is refused
  // before a byte of it is buffered.
  app.post(
    "/api/_debug/bug-report",
    debugPostJsonOnly(log),
    bodyLimit({ maxSize: BUG_REPORT_MAX_BODY_BYTES, onError: (c) => c.body(null, HTTP_STATUS.contentTooLarge) }),
    async (c) => {
      const parsed = bugReportInput.safeParse(await readJsonBody(c));
      if (!parsed.success) {
        return c.json({ error: "invalid bug report", issues: z.prettifyError(parsed.error) }, HTTP_STATUS.badRequest);
      }
      const capturedAt = new Date(now());
      const repoRoot = process.cwd();
      const record: BugReportRecord = {
        id: mintBugReportId(),
        version: versionIdentity(),
        capturedAt: capturedAt.toISOString(),
        build: readBuildIdentity(repoRoot, options.childProcessEnv),
        window: resolveEvidenceWindow(capturedAt.getTime(), parsed.data.windowMinutes),
        note: parsed.data.note,
        client: parsed.data.client ?? null,
        server: snapshotServerEvidence(resolveEvidenceWindow(capturedAt.getTime(), parsed.data.windowMinutes), rings, {
          wireCaptureEnabled,
          ...(rpgTrace === undefined ? {} : { rpgTrace }),
          ...(memoryRecall === undefined ? {} : { memoryRecall }),
        }),
      };
      const written = await writeBugReport({ repoRoot, record, secrets: secretLiterals(options.env) });
      if (written === null) {
        // The scrub is fail-closed (`redactKnownSecrets` returns "" when a literal survived). A blank file nobody
        // notices is the worse outcome; refuse loudly and let the owner re-report.
        return c.json({ error: "report refused — the credential scrub could not guarantee removal, nothing was written" }, HTTP_STATUS.internalServerError);
      }
      return c.json({ id: record.id, capturedAt: record.capturedAt, build: record.build, written, sources: record.server.sources });
    },
  );

  app.get("/api/_debug/logs", (c) =>
    c.json({
      logs: collectLogs(rings.logs, {
        limit: toDebugLimit(c.req.query("limit"), DEFAULT_LOG_LIMIT),
        minLevel: levelValue(c.req.query("level")),
        requestId: c.req.query("requestId"),
        q: c.req.query("q"),
      }),
    }),
  );

  // The one-socket-per-tab pin: `?userId=` narrows to one principal, omitted counts every live socket in
  // the process. A tab that opened a GAME chat must not move this number.
  if (sockets !== undefined) {
    app.get("/api/_debug/stream/sockets", (c) => {
      const userId = c.req.query("userId");
      return c.json({ liveSockets: sockets.liveSocketCount(userId === undefined ? undefined : userIdSchema.parse(userId)) });
    });
  }

  app.get("/api/_debug/errors", (c) =>
    c.json({ errors: collectErrors(rings.logs, toDebugLimit(c.req.query("limit"), DEFAULT_LIST_LIMIT)) } satisfies DebugErrorsResponse),
  );

  // The WIRE-CAPTURE read (TASK-24): the final provider request body each chat backend sent, filterable by
  // `chatId` (the harness's correlation key) or `backend`. Host-only (this debug gate); read-only, no table.
  // Returns `[]` when capture is off (the ring is never written) — prod-safe by construction.
  //
  // `enabled` is what makes that empty read LEGIBLE: without it a reader cannot tell "the recorder is
  // off" (apparatus absent — a run that is not a verdict) from "the recorder is on and nothing was sent"
  // (an honest zero), and `wire-tap captures` could only print a caveat and exit clean either way. It is the
  // REQUEST-SINK decision (compose, from the record), not a re-derivation — see `wireCaptureEnabled`.
  app.get(WIRE_CAPTURES_ROUTE, (c) => {
    // THE FILTER IS BUILT AS AN ANNOTATED LITERAL, NOT A CONDITIONAL SPREAD, AND THAT IS THE ENFORCER.
    // `?backend=` is the QUERY vocabulary (the axis a reader and `wire-tap --backend` both say); the ring's
    // field is `providerId`. A route that spreads `{ backend }` into `recentWireCaptures` gets no check, because
    // a SPREAD is exempt from TypeScript's excess-property check, so a filter key the ring has never heard of
    // type-checked clean and every `?backend=` read silently returned the WHOLE ring. A filter that answers
    // "everything" to a narrowing ask is a lying instrument, which is worse than an absent one. Spelling the
    // object as `WireCaptureFilter` makes the next divergence a COMPILE error rather than a silent superset.
    const chatId = c.req.query("chatId");
    const filter: WireCaptureFilter = {
      chatId: chatId === undefined ? undefined : CHAT_ID.parse(chatId),
      providerId: c.req.query("backend"),
      limit: toDebugLimit(c.req.query("limit"), DEFAULT_LIST_LIMIT),
    };
    const captures = recentWireCaptures(rings.wireCaptures, filter);
    return c.json({ enabled: wireCaptureEnabled(), count: captures.length, captures } satisfies WireCapturesResponse);
  });

  // The RESPONSE half of the same picture: what each turn actually returned (finish/stop reason, token counts,
  // tool-call names + raw args, content/reasoning lengths). The request ring alone cannot tell a tool-only
  // completion apart from a provider that returned nothing — this is what closes that. Metadata only, never
  // reply text. Empty when capture is off.
  //
  // `enabled` is the same compose decision as the request read: compose wires the outcome recorder
  // into the engine on exactly the gate it wires the request sink on.
  app.get("/api/_debug/wire/outcomes", (c) => {
    const chatId = c.req.query("chatId");
    const outcomes = recentTurnOutcomes(rings.turnOutcomes, {
      ...(chatId !== undefined ? { chatId: CHAT_ID.parse(chatId) } : {}),
      limit: toDebugLimit(c.req.query("limit"), DEFAULT_LIST_LIMIT),
    }).map(outcomeRow);
    return c.json({ enabled: wireCaptureEnabled(), count: outcomes.length, outcomes } satisfies WireOutcomesResponse);
  });

  // The scoped capture: with `WIRE_CAPTURE=scoped` the sink records only the turns armed here, for one connection or
  // the routes a match names, each for a bounded number of turns; `/wire/captures` reads what they produced. The two
  // writes take the bug report's JSON-only check, so a forged form POST is refused before its body is read.
  const scopeState = (): WireCaptureScopeResponse => ({ scoped: wireCaptureScope !== undefined, armed: wireCaptureScope?.armed() ?? [] });
  const scopeBodyLimit = bodyLimit({ maxSize: WIRE_CAPTURE_SCOPE_MAX_BODY_BYTES, onError: (c) => c.body(null, HTTP_STATUS.contentTooLarge) });
  app.get(WIRE_CAPTURE_SCOPE_ROUTES.state, (c) => c.json(scopeState()));
  app.post(WIRE_CAPTURE_SCOPE_ROUTES.arm, debugPostJsonOnly(log), scopeBodyLimit, async (c) => {
    if (wireCaptureScope === undefined) {
      return c.json({ error: "this server does not run scoped wire capture (WIRE_CAPTURE=scoped)" }, HTTP_STATUS.conflict);
    }
    const parsed = wireCaptureArmInputSchema.safeParse(await readJsonBody(c));
    if (!parsed.success) {
      return c.json({ error: "invalid capture target", issues: z.prettifyError(parsed.error) }, HTTP_STATUS.badRequest);
    }
    wireCaptureScope.arm(parsed.data.target, parsed.data.turns);
    return c.json(scopeState());
  });
  app.post(WIRE_CAPTURE_SCOPE_ROUTES.disarm, debugPostJsonOnly(log), scopeBodyLimit, (c) => {
    wireCaptureScope?.disarm();
    return c.json(scopeState());
  });

  app.get("/api/_debug/requests", (c) => {
    const userId = c.req.query("userId");
    const limit = toDebugLimit(c.req.query("limit"), DEFAULT_LIST_LIMIT);
    if (userId === undefined) {
      return c.json({ requests: rings.requests.recent(limit).map(requestRecordRow) });
    }
    const filtered = rings.requests.recent().filter((r) => r.userId === userId);
    return c.json({ requests: filtered.slice(0, limit).map(requestRecordRow) });
  });

  app.get("/api/_debug/traces", (c) => {
    const traces = rings.traces.recent(toDebugLimit(c.req.query("limit"), DEFAULT_LIST_LIMIT)).map((t) => ({
      requestId: t.requestId,
      startedAt: t.startedAt,
      durationMs: t.durationMs,
      rootName: t.rootName,
      status: t.status,
      totals: t.totals,
    }));
    return c.json({ count: traces.length, traces } satisfies RequestTracesResponse);
  });
  app.get("/api/_debug/traces/:requestId", (c) => {
    const traceRecord = rings.traces.get(c.req.param("requestId"));
    return traceRecord === undefined ? c.json({ error: "no trace recorded for that requestId" }, HTTP_STATUS.notFound) : c.json(traceRecord);
  });

  if (appSettingRows !== null) {
    app.get("/api/_debug/config/app", async (c) =>
      c.json({
        effective: effectiveConfig === undefined ? null : effectiveConfig(),
        rows: (await appSettingRows()).map((row) => ({ key: row.key, value: row.value, updatedAt: row.updatedAt })),
      }),
    );
  }

  if (db !== undefined) {
    app.get("/api/_debug/db/stats", async (c) => c.json({ tables: await tableCounts(db), auditFailures: options.auditFailures() }));
    app.get("/api/_debug/db/integrity", async (c) => c.json(await integrityProbe(db, log)));
    app.get("/api/_debug/db/chat/:id", async (c) => c.json(await inspectChatState(db, CHAT_ID.parse(c.req.param("id")))));
    // DIAGNOSTIC PROVENANCE: stamps no product read uses. `?pluginId=` narrows the asset links; `?ownerId=`
    // narrows the embedding generations and sweep state.
    app.get("/api/_debug/db/plugin-assets", async (c) => {
      const pluginId = c.req.query("pluginId");
      const assetLinks = await pluginAssetRows(db, {
        ...(pluginId !== undefined ? { pluginId: typeIdSchema(ID_PREFIX.plugin).parse(pluginId) } : {}),
        limit: toDebugLimit(c.req.query("limit"), DEFAULT_LIST_LIMIT),
      });
      return c.json({ count: assetLinks.length, assets: assetLinks });
    });
    app.get("/api/_debug/db/embeddings", async (c) => {
      const ownerId = c.req.query("ownerId");
      return c.json(await embedStateReport(db, ownerId === undefined ? {} : { ownerId: userIdSchema.parse(ownerId) }));
    });
    // LIST probes: id-discovery so a harness stops re-deriving ids through the client query cache.
    app.get("/api/_debug/db/chats", async (c) => {
      const chats = await chatListSummaries(db);
      return c.json({ count: chats.length, chats });
    });
    app.get("/api/_debug/db/characters", async (c) => {
      const characters = await characterListSummaries(db);
      return c.json({ count: characters.length, characters });
    });

    // ── CONFIG probes ──────────────────────────────────────────────────────────────────────────────────
    // The stored settings planes, read from the ROW. These exist because the alternative was screenshotting
    // the settings UI, which proves what the UI displays, not what the row holds — and the two have diverged.
    // `deploymentFloor` is threaded into every render-policy answer so `trustHtml: null` ("inherit") resolves
    // to a real verdict instead of leaving the reader to guess what it inherits.
    const deploymentFloor = (): DeploymentRenderPolicy | null => {
      if (effectiveConfig === undefined) {
        return null;
      }
      const cfg = effectiveConfig();
      return { defaultHtmlStep: cfg.defaultHtmlStep, forbidExternalMedia: cfg.forbidExternalMedia };
    };

    app.get("/api/_debug/config/user", async (c) => {
      const userId = c.req.query("userId");
      const users = await userSettingsRows(db, userId === undefined ? undefined : userIdSchema.parse(userId));
      return c.json({ count: users.length, users });
    });

    app.get("/api/_debug/config/chat/:id", async (c) => {
      const chatId = CHAT_ID.parse(c.req.param("id"));
      const room = await chatConfigRow(db, chatId);
      if (room === null) {
        return c.json({ error: "no such chat" }, HTTP_STATUS.notFound);
      }
      // Room + game together: the two halves are always read as a pair, and a game-less room is a real,
      // frequently-relevant answer (`rpg: null` ≠ "the probe failed").
      return c.json({ room, rpg: await rpgGameForChat(db, chatId) });
    });

    app.get("/api/_debug/config/characters", async (c) => {
      const rows = await characterPolicySweep(db, deploymentFloor());
      return c.json({ count: rows.length, characters: rows });
    });

    app.get("/api/_debug/config/character/:id", async (c) => {
      const detail = await characterDetailRow(db, typeIdSchema(ID_PREFIX.character).parse(c.req.param("id")), deploymentFloor());
      return detail === null ? c.json({ error: "no such character" }, HTTP_STATUS.notFound) : c.json(detail);
    });

    // Presets carry the section ORDER/depth and the gen settings (`maxOutputTokens`, reasoning effort) — the
    // knobs a wire capture shows the EFFECT of without naming the source. `?ownerId=` narrows.
    app.get("/api/_debug/config/presets", async (c) => {
      const ownerId = c.req.query("ownerId");
      const rows = await presetRows(db, ownerId === undefined ? undefined : userIdSchema.parse(ownerId));
      return c.json({ count: rows.length, presets: rows });
    });

    app.get("/api/_debug/config/personas", async (c) => {
      const ownerId = c.req.query("ownerId");
      const rows = await personaRows(db, ownerId === undefined ? undefined : userIdSchema.parse(ownerId));
      return c.json({ count: rows.length, personas: rows });
    });

    // The AUTOMATION FIRE LOG: the durable `automation_fires` ledger, newest-first, principal-blind across the
    // deployment (the owner-scoped `automation.listFires` verb answers per rule for its author; a harness
    // driving a live stage needs the whole log — "why didn't my rule fire" with the per-arm `detail`). The
    // in-flight `reserved` hold is excluded exactly as every domain read excludes it. `?chatId=` / `?ruleId=`
    // narrow; the analysis arm's diagnostic LINES are already in `/api/_debug/logs` — this is the durable half.
    app.get("/api/_debug/automation/fires", async (c) => {
      const chatId = c.req.query("chatId");
      const ruleId = c.req.query("ruleId");
      const fires = await automationFireRows(db, {
        ...(chatId !== undefined ? { chatId: CHAT_ID.parse(chatId) } : {}),
        ...(ruleId !== undefined ? { ruleId: typeIdSchema(ID_PREFIX.automationRule).parse(ruleId) } : {}),
        limit: toDebugLimit(c.req.query("limit"), DEFAULT_LIST_LIMIT),
      });
      return c.json({ count: fires.length, fires });
    });
  }
  if (rpgTrace !== undefined) {
    // The rpg flight recorder: the per-turn trace stream, filterable by `chatId` (a chat's events) or
    // `turnId` (one turn's tool + staging events). Host-only introspection, no table (D75).
    app.get("/api/_debug/rpg/traces", (c) => {
      const chatId = c.req.query("chatId");
      const turnId = c.req.query("turnId");
      const events = rpgTrace
        .recent({
          ...(chatId !== undefined ? { chatId: CHAT_ID.parse(chatId) } : {}),
          ...(turnId !== undefined ? { turnId } : {}),
          limit: toDebugLimit(c.req.query("limit"), DEFAULT_LIST_LIMIT),
        })
        .map((record) => ({ seq: record.seq, at: record.at, event: record.event }));
      return c.json({ count: events.length, events } satisfies RpgTracesResponse);
    });
  }
  if (memoryRecall !== undefined) {
    // The memory-recall flight recorder: every `{{memory}}` recall's slice — the query, the pool, the
    // candidate set, the admitted blocks with their scores, and the reason the top rejects lost. `?chatId=`
    // narrows to one room. Host-only introspection, no table (D75).
    app.get("/api/_debug/memory/recalls", (c) => {
      const chatId = c.req.query("chatId");
      const recalls = memoryRecall.recent({
        ...(chatId !== undefined ? { chatId: CHAT_ID.parse(chatId) } : {}),
        limit: toDebugLimit(c.req.query("limit"), DEFAULT_LIST_LIMIT),
      });
      return c.json({ count: recalls.length, recalls });
    });
  }
}
