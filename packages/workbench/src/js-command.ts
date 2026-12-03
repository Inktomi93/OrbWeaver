// The `js` command's host half: run the script once in the plugin guest runtime and print what it logged. The guest has
// no `console`, so a one-line prelude routes `console` to the guest's own log, and its lines come back as stdout
// (info) and stderr (warn and error). The prelude shares the script's first line, so an error line number matches.
import type { SnippetResult } from "@orb/contracts/plugin";
import { PLUGIN_CAPABILITY_ERROR_NAME, PLUGIN_LOG_LEVELS, pluginCapabilityRefused } from "@orb/contracts/plugin";
import type { RunGuestScript, WorkbenchRefusal } from "./contract/index.ts";
import type { HostResult } from "./host-result.ts";

const CONSOLE_PRELUDE =
  "(() => { const log = orb.host(1).log; const text = (values) => values.map((value) => (typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value))).join(' '); globalThis.console = { log: (...values) => log.info(text(values)), info: (...values) => log.info(text(values)), warn: (...values) => log.warn(text(values)), error: (...values) => log.error(text(values)) }; })();";

const LOG_LINE = new RegExp(`^\\[(${PLUGIN_LOG_LEVELS.join("|")})\\] (.*)$`, "su");

function output(result: SnippetResult, onRefusal: ((refusal: Pick<WorkbenchRefusal, "code" | "detail">) => void) | undefined): HostResult {
  let stdout = "";
  let stderr = "";
  for (const line of result.logLines) {
    const [, level, message] = LOG_LINE.exec(line) ?? [];
    if (level === "info") {
      stdout += `${message ?? ""}\n`;
    } else {
      stderr += `${message ?? line}\n`;
    }
  }
  if (result.error !== undefined) {
    const where = result.errorLine === undefined ? "" : ` (line ${String(result.errorLine)})`;
    const line = `js: ${result.error}${where}`;
    // A refused CAPABILITY is the sandbox saying no, which the build's trace keeps. The host marks it on the result it
    // minted; the guest's own `error.name` never decides it, because a script can throw an object that borrows the name.
    // The record names the grant and never the guest's text, so a script cannot choose what the trace says.
    if (result.refusedCapability !== undefined) {
      onRefusal?.({ code: `guest:${PLUGIN_CAPABILITY_ERROR_NAME}`, detail: `js: ${pluginCapabilityRefused(result.refusedCapability)}` });
    }
    stderr += `${line}\n`;
  }
  return { stdout, stderr, exitCode: result.error === undefined ? 0 : 1 };
}

/** Run `source` in a fresh plugin guest and answer as the `js` command; the guest ends when `signal` aborts. A refused
 *  capability reaches `onRefusal` as the one refusal the sandbox made; the caller stamps the command it came from. */
export async function runJsCommand(
  runGuestScript: RunGuestScript,
  source: string,
  signal: AbortSignal,
  onRefusal?: ((refusal: Pick<WorkbenchRefusal, "code" | "detail">) => void) | undefined,
): Promise<HostResult> {
  return output(await runGuestScript(`${CONSOLE_PRELUDE}${source}`, signal), onRefusal);
}
