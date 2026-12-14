// domain/buddy/substrate/plugin-run — what `run` and `logs plugin` print. A dev run's answer names what the plugin
// registered, the lines it logged and its call's answer, all as the plugin host reported them; the host adds no id of
// its own, so the buddy's context gets the plugin's output and nothing that names the user, a room or a stored key.
import type { PluginLogView } from "@orb/contracts/plugin";
import type { WorkbenchAnswer } from "@orb/workbench";
import type { PluginTrialOutcome } from "#src/ports/plugin.needs.ts";

const RUN_FAILED_EXIT = 1;

const logText = (log: readonly PluginLogView[]): string => log.map(({ level, message }) => `[${level}] ${message}\n`).join("");

/** The bounded plugin log as `logs plugin` prints it, one `[level] message` line each. */
export function pluginLogLines(log: readonly PluginLogView[]): readonly string[] {
  return log.map(({ level, message }) => `[${level}] ${message}`);
}

/** A dev run's outcome as the `run` command prints it. */
export function trialAnswer(outcome: PluginTrialOutcome): WorkbenchAnswer {
  if (outcome.kind === "refused") {
    return { stdout: "", stderr: `run: the bundle was refused: ${outcome.error}\n`, exitCode: RUN_FAILED_EXIT };
  }
  if (outcome.kind === "activation-failed") {
    return { stdout: logText(outcome.log), stderr: `run: main.js failed: ${outcome.error}\n`, exitCode: RUN_FAILED_EXIT };
  }
  const registered = Object.entries(outcome.registrations).flatMap(([kind, names]) => (names.length === 0 ? [] : [`  ${kind}: ${names.join(", ")}\n`]));
  const stdout = `${registered.length === 0 ? "registered nothing\n" : `registered:\n${registered.join("")}`}${logText(outcome.log)}`;
  const { call } = outcome;
  if (call === undefined) {
    return { stdout, stderr: "", exitCode: 0 };
  }
  return call.ok
    ? { stdout: `${stdout}returned: ${call.value}\n`, stderr: "", exitCode: 0 }
    : { stdout, stderr: `run: the call failed: ${call.error}\n`, exitCode: RUN_FAILED_EXIT };
}
