// domain/plugin/substrate/failure-log — the ONE operator-visible line for a plugin failure: which plugin
// (`pluginSlug`), what kind of failure (`kind`), and why (`cause`). Each failure is logged at exactly one site;
// a caller that already logged it must not log it again higher up the stack.

import { PluginHostDeadlineError } from "@orb/contracts/plugin";
import { errorMessage } from "@orb/kit/error-message";
import type { Logger } from "#foundation/observability";
import { getLog } from "#foundation/observability";
import type { PluginFailureLine } from "#infra/plugin-host";

const PLUGIN_FAILURE_KINDS = [
  "activation-failed",
  "guest-error",
  "host-deadline",
  "host-busy",
  "broker-unavailable",
  "display-deadline",
  "macro-deadline",
  "prompt-deadline",
  "ui-crash",
  "auto-disabled",
] as const;
type PluginFailureKind = (typeof PLUGIN_FAILURE_KINDS)[number];

/** Kinds that leave the plugin unusable log at error; a failed single call logs at warn. */
const ERROR_KINDS: ReadonlySet<PluginFailureKind> = new Set<PluginFailureKind>(["activation-failed", "auto-disabled"]);

/** A guest controls its error text, so the logged cause is cut the way `reportUiCrash` cuts its reason. */
const CAUSE_MAX_CHARS = 200;
const TRUNCATION_MARK = "…[truncated]";

/** The failure line, for a caller whose guest can repeat it per call: it goes to {@link PluginHostPort.logFailure}. */
export function pluginFailureLine(pluginSlug: string, kind: PluginFailureKind, cause: string): PluginFailureLine {
  const bounded = cause.length > CAUSE_MAX_CHARS ? `${cause.slice(0, CAUSE_MAX_CHARS)}${TRUNCATION_MARK}` : cause;
  return { level: ERROR_KINDS.has(kind) ? "error" : "warn", fields: { pluginSlug, kind, cause: bounded }, message: "plugin: failure" };
}

export function logPluginFailure(pluginSlug: string, kind: PluginFailureKind, cause: string, logger: Logger): void {
  const line = pluginFailureLine(pluginSlug, kind, cause);
  getLog(logger)[line.level](line.fields, line.message);
}

/** The cause a rejected guest invocation logs: the guest's own error text when a host deadline names one, else the error's
 *  message. */
export function invokeFailureCause(error: unknown): string {
  return error instanceof PluginHostDeadlineError && error.guestCause !== undefined ? error.guestCause : errorMessage(error);
}

/** Classify a rejected guest invocation by the host's error class, which the broker wire decodes; a guest's own error
 *  is a guest error whatever it named itself. `isHostUnavailable` is the host's own refusal test. */
export function invokeFailureKind(error: unknown, isHostUnavailable: (error: unknown) => boolean): PluginFailureKind {
  if (error instanceof PluginHostDeadlineError) {
    return "host-deadline";
  }
  // Host-side teardown (a lost broker or runtime) is the host failing, not the guest: the host's own test, by class.
  if (isHostUnavailable(error)) {
    return "broker-unavailable";
  }
  return "guest-error";
}
