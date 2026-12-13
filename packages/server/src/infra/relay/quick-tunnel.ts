// The quick-tunnel process: the pinned, verified binary spawned directly with the server's child environment, so no
// reserved or secret name reaches it. The child stays in this server's process group and dies with it;
// `--no-autoupdate` keeps the binary from replacing itself past the pin.
//
// THE URL COMES ONLY FROM THE LINE AFTER CLOUDFLARED'S "created" BANNER. The binary prints
// `https://api.trycloudflare.com` and `https://login.trycloudflare.com` in its error lines; matching any
// `https://<label>.trycloudflare.com` in any output would admit a foreign host and show the owner a link that is not
// theirs. The first banner URL per process wins; later output never replaces it.

import type { ChildProcessByStdio, SpawnOptionsWithStdioTuple, StdioNull, StdioPipe } from "node:child_process";
import { spawn } from "node:child_process";
import process from "node:process";
import type { Readable } from "node:stream";
import type { OwnedRelayProcess, RelayEvents, RelayExecutionDeps } from "./contract.ts";

// The one launch shape the tunnel uses, narrow enough for a test to record its options.
type SpawnTunnel = (
  command: string,
  args: readonly string[],
  options: SpawnOptionsWithStdioTuple<StdioNull, StdioPipe, StdioPipe>,
) => ChildProcessByStdio<null, Readable, Readable>;

const QUICK_TUNNEL_PARENT = "trycloudflare.com";
const QUICK_TUNNEL_LABEL = /^[a-z0-9]+(?:-[a-z0-9]+)+$/u;
const BANNER_URL = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/u;
// A line longer than this is no banner line, so the unterminated tail is dropped rather than held.
const MAX_LINE_CHARS = 4096;
export const RELAY_STOP_GRACE_MS = 5000;

/** The canonical origin of a quick-tunnel URL, or null. Exact shape only: https, one hyphenated label directly under
 *  `trycloudflare.com`, no port, credentials, path, query or fragment. */
function quickTunnelOrigin(candidate: string): string | null {
  if (!URL.canParse(candidate)) {
    return null;
  }
  const url = new URL(candidate);
  const bare = url.port === "" && url.username === "" && url.password === "" && url.pathname === "/" && url.search === "" && url.hash === "";
  if (url.protocol !== "https:" || !bare) {
    return null;
  }
  const dot = url.hostname.indexOf(".");
  const label = url.hostname.slice(0, dot);
  return dot > 0 && url.hostname.slice(dot + 1) === QUICK_TUNNEL_PARENT && QUICK_TUNNEL_LABEL.test(label) ? url.origin : null;
}

// Feeds output chunks through a line splitter and reports the first valid URL on a line after the banner.
function bannerUrlReader(onUrl: (url: string) => void): (chunk: string) => void {
  let carry = "";
  let bannerSeen = false;
  let reported = false;
  return (chunk) => {
    if (reported) {
      return;
    }
    const lines = (carry + chunk).split("\n");
    carry = (lines.pop() ?? "").slice(-MAX_LINE_CHARS);
    for (const line of lines) {
      if (!bannerSeen) {
        bannerSeen = line.includes("quick Tunnel has been created!");
        continue;
      }
      const match = BANNER_URL.exec(line);
      const origin = match === null ? null : quickTunnelOrigin(match[0]);
      if (origin !== null) {
        reported = true;
        onUrl(origin);
        return;
      }
    }
  };
}

/** Spawns `executable` as a quick tunnel to `origin`, starting it with `deps.childEnv()`. `onExit` fires once, for an
 *  exit or a spawn failure. `deps.schedule` arms the SIGKILL grace after a stop, so the caller owns the timer.
 *  `deps.spawnTunnel` replaces node's `spawn` for a test that reads the launch. */
export function spawnQuickTunnel(
  executable: string,
  origin: string,
  events: RelayEvents,
  deps: Pick<RelayExecutionDeps, "schedule" | "childEnv"> & { readonly spawnTunnel?: SpawnTunnel },
): OwnedRelayProcess {
  const child = (deps.spawnTunnel ?? spawn)(executable, ["tunnel", "--url", origin, "--no-autoupdate"], {
    stdio: ["ignore", "pipe", "pipe"],
    env: deps.childEnv(),
  });
  const settled = new Promise<void>((resolve) => child.once("close", () => resolve()));
  let ended = false;
  let cancelForce: (() => void) | undefined;
  // A server that exits without its shutdown (a crash, a direct exit) still takes the relay down with it.
  const killWithServer = (): void => {
    child.kill("SIGKILL");
  };
  process.once("exit", killWithServer);
  const end = (detail: string): void => {
    if (ended) {
      return;
    }
    ended = true;
    process.removeListener("exit", killWithServer);
    cancelForce?.();
    events.onExit(detail);
  };
  const read = bannerUrlReader((url) => {
    if (!ended) {
      events.onUrl(url);
    }
  });
  child.stdout.setEncoding("utf8").on("data", read);
  child.stderr.setEncoding("utf8").on("data", read);
  child.on("exit", (code, signal) => {
    end(`cloudflared exited (code ${String(code)}, signal ${String(signal)})`);
  });
  child.on("error", (err) => {
    child.kill("SIGKILL");
    end(`cloudflared failed: ${err.message}`);
  });
  const stop = (): void => {
    if (ended || cancelForce !== undefined) {
      return;
    }
    child.kill("SIGINT");
    cancelForce = deps.schedule(() => {
      child.kill("SIGKILL");
    }, RELAY_STOP_GRACE_MS);
  };
  return {
    stop,
    settled,
    async [Symbol.asyncDispose](): Promise<void> {
      stop();
      await settled;
    },
  };
}
