import type { RpgTraceRecord } from "@orb/contracts/rpg";
import type { GetEffectiveConfigOp, GlobalSettingView } from "@orb/contracts/settings";
import type { DatabaseHandle } from "@orb/db/wiring";
import type { InferenceDeps, WireCaptureControl } from "@orb/inference";
import type { ChatId, UserId } from "@orb/kit/ids";
import type { Clock } from "@orb/kit/time";
import type { Context } from "hono";
import type { Env } from "#foundation/env/record";
import type { AuditWiring } from "./audit-wiring.ts";
import type { Logger, ObservabilityRings } from "./logging.ts";

/**
 * True means a presented credential belongs to the box owner (D17), never a delegated administrator
 * or an inferred principal. This verdict short-circuits both token verification and the disabled-token
 * refusal, so an origin or ambient identity alone must not grant it.
 * The synchronous context port uses the principal already resolved with the raw TCP peer; resolving
 * bare headers again loses that evidence. A throwing implementation fails the request with the app's error answer;
 * only `true` opens the gate.
 */
export interface AdminAuthChecker {
  isAdmin: (c: Context) => boolean;
}

export interface RecorderFilter {
  chatId?: ChatId;
  limit?: number;
}

interface RpgRecorderFilter extends RecorderFilter {
  turnId?: string;
}

export interface RpgTraceInspector {
  recent: (filter: RpgRecorderFilter) => readonly RpgTraceRecord[];
}

export interface MemoryRecallInspector {
  recent: (filter: RecorderFilter) => readonly object[];
}

export interface SocketInspector {
  liveSocketCount: (userId?: UserId) => number;
}

export interface DebugAuthOptions {
  expectedToken: string | undefined;
  adminAuth?: AdminAuthChecker;
}

export interface DebugRoutesOptions {
  /** The parsed env record: the build posture, the diagnostics inputs and the secret literals the bug report scrubs. */
  readonly env: Env;
  /** The environment the bug report's `git` child starts with. */
  readonly childProcessEnv: InferenceDeps["env"]["childProcessEnv"];
  /** Required selection prevents a configured app from silently omitting its stored settings view. */
  readonly appSettingRows: (() => Promise<readonly GlobalSettingView[]>) | null;
  db?: DatabaseHandle;
  rpgTrace?: RpgTraceInspector;
  memoryRecall?: MemoryRecallInspector;
  sockets?: SocketInspector;
  effectiveConfig?: GetEffectiveConfigOp;
  /** The live capture decision for both wire reads; compose makes it, so foundation never re-reads the knob. */
  readonly wireCaptureEnabled: () => boolean;
  /** The scoped capture's control, present only when compose built the runtime scoped (`WIRE_CAPTURE=scoped`). */
  readonly wireCaptureScope?: WireCaptureControl;
  auth?: DebugAuthOptions | string;
  /** The root's logger the probes' warnings fall back to outside a request. */
  readonly log: Logger;
  /** The root's rings the log, request and bug-report reads serve. */
  readonly rings: ObservabilityRings;
  /** The root's suppressed audit failures (`AuditWiring.failures`) the db stats read reports. */
  readonly auditFailures: AuditWiring["failures"];
  /** The root's clock; a bug report's capture instant and window read it, as the rings they slice do. */
  readonly now: Clock;
}

interface BugReportRecorder {
  readonly recent: MemoryRecallInspector["recent"];
}

/** Opaque recorder output is preserved; absence remains an explicit unavailable source in the bundle. */
export interface BugReportInspectors {
  readonly rpgTrace?: BugReportRecorder;
  readonly memoryRecall?: BugReportRecorder;
  /** The live wire-capture decision the debug routes report. */
  readonly wireCaptureEnabled: DebugRoutesOptions["wireCaptureEnabled"];
}
