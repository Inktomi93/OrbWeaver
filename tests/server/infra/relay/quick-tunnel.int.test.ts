// @subject packages/server/src/infra/relay/quick-tunnel.ts
// The tunnel child starts with exactly the environment its injected child-environment builder returns, never the
// parent process's. That builder's refusal of a reserved or secret name is proven in
// tests/server/foundation/env/record/child-refused-names.test.ts. The injected spawn records the launch, then starts a
// real node child with those exact options in place of the pinned binary, the external edge; it prints cloudflared's
// banner so the URL is read from the child's own output streams.
import { spawn } from "node:child_process";
import process from "node:process";
import { expect, test } from "@orb/testkit/node";
import { processEnvValue } from "@orb/tooling/floor/process/process-env";
import { RELAY_STOP_GRACE_MS, spawnQuickTunnel } from "#server/infra/relay/quick-tunnel.ts";

type SpawnTunnel = NonNullable<Parameters<typeof spawnQuickTunnel>[3]["spawnTunnel"]>;

const ORIGIN = "http://127.0.0.1:4173";
const EXECUTABLE = "/pinned/cloudflared";
const RELAY_URL = "https://calm-river-four-birds.trycloudflare.com";
// A name only the built child environment holds: the parent process never sets it.
const BUILT_MARKER = "ORB_RELAY_CONTROL";
// The host names a node child needs to start on every platform, kept in the built record with their own values.
const HOST_NAMES = ["PATH", "SystemRoot"] as const;
const BANNER_SCRIPT = `process.stderr.write("INF |  Your quick Tunnel has been created! Visit it at:  |\\nINF |  ${RELAY_URL}  |\\n"); setInterval(() => undefined, 1000);`;

test("the tunnel child's launch carries exactly the built child environment, in the quick-tunnel argv form", async () => {
  const host = Object.fromEntries(
    HOST_NAMES.flatMap((name) => {
      const value = processEnvValue(name);
      return value === undefined ? [] : [[name, value] as const];
    }),
  );
  const built = { ...host, [BUILT_MARKER]: "1" };
  const launches: { readonly command: string; readonly args: readonly string[]; readonly env: NodeJS.ProcessEnv | undefined }[] = [];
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
        childEnv: () => built,
        spawnTunnel: recordingSpawn,
      },
    );
    await expect.poll(() => urls).toEqual([RELAY_URL]);
  }

  // Disposal stopped and joined the child, which ended once.
  expect(launches.map(({ command, args }) => ({ command, args }))).toStrictEqual([
    { command: EXECUTABLE, args: ["tunnel", "--url", ORIGIN, "--no-autoupdate"] },
  ]);
  // Names before values: a launch that hands the child the parent's environment must fail without printing its secrets.
  expect(launches.map(({ env }) => Object.keys(env ?? {}).sort())).toEqual([[...HOST_NAMES.filter((name) => name in host), BUILT_MARKER].sort()]);
  expect(launches[0]?.env).toBe(built);
  expect(armed).toEqual([RELAY_STOP_GRACE_MS]);
  expect(exits).toHaveLength(1);
});
