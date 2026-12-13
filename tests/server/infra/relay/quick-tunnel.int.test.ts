// @subject packages/server/src/infra/relay/quick-tunnel.ts
// The tunnel child starts with the server's child environment, never the parent's: a reserved agent SDK key and the
// database URL set on the parent record are absent from its options. The injected spawn records the launch, then starts
// a real node child with those exact options in place of the pinned binary, the external edge; it prints cloudflared's
// banner so the URL is read from the child's own output streams.
import { spawn } from "node:child_process";
import process from "node:process";
import { RESERVED_CLAUDE_ENV_KEYS } from "@orb/contracts/preset";
import { DATABASE_URL_KEY } from "@orb/server/foundation/data-layout";
import { childEnvFrom } from "@orb/server/foundation/env/record";
import { expect, test } from "@orb/testkit/node";
import { processEnvValue } from "@orb/tooling/floor/process/process-env";
import { RELAY_STOP_GRACE_MS, spawnQuickTunnel } from "#server/infra/relay/quick-tunnel.ts";

type SpawnTunnel = NonNullable<Parameters<typeof spawnQuickTunnel>[3]["spawnTunnel"]>;

const ORIGIN = "http://127.0.0.1:4173";
const EXECUTABLE = "/pinned/cloudflared";
const RELAY_URL = "https://calm-river-four-birds.trycloudflare.com";
// A name the child environment neither reads nor refuses: it must arrive, so each absence is the builder's doing.
const INHERITED_CONTROL = "ORB_RELAY_CONTROL";
// The host names a node child needs to start on every platform, kept in the parent record with their own values.
const HOST_NAMES = ["PATH", "SystemRoot"] as const;
const BANNER_SCRIPT = `process.stderr.write("INF |  Your quick Tunnel has been created! Visit it at:  |\\nINF |  ${RELAY_URL}  |\\n"); setInterval(() => undefined, 1000);`;

test("the tunnel child's launch carries the server's child environment without a reserved name, in the quick-tunnel argv form", async () => {
  const host = Object.fromEntries(
    HOST_NAMES.flatMap((name) => {
      const value = processEnvValue(name);
      return value === undefined ? [] : [[name, value] as const];
    }),
  );
  const reserved = [...RESERVED_CLAUDE_ENV_KEYS, DATABASE_URL_KEY];
  const parent = { ...host, [INHERITED_CONTROL]: "1", ...Object.fromEntries(reserved.map((name) => [name, "reserved-value"])) };
  const launches: { readonly command: string; readonly args: readonly string[]; readonly env: unknown }[] = [];
  const recordingSpawn: SpawnTunnel = (command, args, options) => {
    launches.push({ command, args, env: options.env });
    return spawn(process.execPath, ["-e", BANNER_SCRIPT], options);
  };
  const armed: number[] = [];
  const urls: string[] = [];
  const exits: string[] = [];

  {
    await using _child = spawnQuickTunnel(
      EXECUTABLE,
      ORIGIN,
      { onUrl: (url) => urls.push(url), onExit: (detail) => exits.push(detail) },
      {
        schedule: (_fn, ms) => {
          armed.push(ms);
          return () => undefined;
        },
        childEnv: () => childEnvFrom(parent),
        spawnTunnel: recordingSpawn,
      },
    );
    await expect.poll(() => urls).toEqual([RELAY_URL]);
  }

  // Disposal stopped and joined the child, which ended once.
  expect(launches).toStrictEqual([{ command: EXECUTABLE, args: ["tunnel", "--url", ORIGIN, "--no-autoupdate"], env: { ...host, [INHERITED_CONTROL]: "1" } }]);
  expect(armed).toEqual([RELAY_STOP_GRACE_MS]);
  expect(exits).toHaveLength(1);
});
