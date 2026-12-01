// The dev front door (`E2E_DEV_CLIENT=1`) observed through the real Playwright config: it moves ONLY the
// single-user project, and it moves both the spec baseURL and the webServer readiness origin together — a
// worker whose baseURL disagreed with the webServer it waits on would drive a front door nothing booted.
import process from "node:process";
import { expect, test } from "@orb/testkit/node";
import { budget } from "@orb/tooling/floor/host/load-budget";
import { spawnNicedTranscript } from "@orb/tooling/floor/process/proc";
import { inheritedProcessEnv } from "@orb/tooling/floor/process/process-env";
import { joinRunMarkerSweep, mintRunMarker, runLeaseEnv, runMarkerTranscriptTeardown } from "@orb/tooling/floor/process/run-marker";
import { LONG_TEST_TIMEOUT_BASE_MS } from "@orb/tooling/floor/testing/test-tags";
import type { TestOptions } from "vitest";
import { z } from "zod";
import { DEV_CLIENT_ENV, E2E_RUN_PORTS } from "./modes.ts";

const EXECUTION_MS = budget(LONG_TEST_TIMEOUT_BASE_MS);
const CASE = { tags: ["slow"], timeout: EXECUTION_MS * 2 } satisfies TestOptions;

// Loads the real config and prints each project's front door, with the origin its webServer gates on. `--list`
// keeps the config from minting the OIDC issuer certificate; it selects every mode.
const CONFIG_PROBE = `import config from "./playwright.config.ts";
const projects = config.projects.map((project) => ({
  name: project.name,
  authMode: project.metadata?.authMode,
  baseURL: project.use?.baseURL,
  devClient: project.metadata?.devClient === true,
  webServerUrl: config.webServer.find((server) => server.env.AUTH_MODE === project.metadata?.authMode)?.url,
}));
process.stdout.write(JSON.stringify(projects));
`;

const projectsSchema = z.array(
  z.object({
    name: z.string(),
    authMode: z.string().optional(),
    baseURL: z.string(),
    devClient: z.boolean(),
    webServerUrl: z.string().optional(),
  }),
);

const SERVER_ORIGIN = `http://127.0.0.1:${String(E2E_RUN_PORTS.stacks.singleUser.server)}`;
const VITE_ORIGIN = `http://127.0.0.1:${String(E2E_RUN_PORTS.stacks.singleUser.vite)}`;

interface RunResult {
  readonly code: number | null;
  readonly stdout: string;
  readonly transcript: string;
}

async function runNode(args: readonly string[], env: NodeJS.ProcessEnv): Promise<RunResult> {
  const lease = mintRunMarker();
  let stdout = "";
  try {
    const result = await spawnNicedTranscript(process.execPath, args, {
      cwd: process.cwd(),
      env: inheritedProcessEnv({ ...env, ...runLeaseEnv(lease) }),
      timeoutMs: EXECUTION_MS,
      teardown: runMarkerTranscriptTeardown(lease),
      onChunk: (chunk, stream): void => {
        if (stream === "stdout") {
          stdout += chunk;
        }
      },
    });
    return { code: result.code, stdout, transcript: result.transcript };
  } finally {
    await joinRunMarkerSweep(lease);
  }
}

const CASES = [
  { label: "default", devClient: undefined, baseURL: SERVER_ORIGIN },
  { label: `${DEV_CLIENT_ENV}=1`, devClient: "1", baseURL: VITE_ORIGIN },
] as const;

test.for(CASES)("the $label run drives the client from $baseURL and gates readiness on the same origin", CASE, async (selected) => {
  const run = await runNode(["--input-type=module", "-e", CONFIG_PROBE, "--", "--list"], {
    ["E2E_ALLOW_DEV_TARGET"]: "0",
    [DEV_CLIENT_ENV]: selected.devClient,
  });
  expect(run.code, run.transcript).toBe(0);
  const projects = projectsSchema.parse(JSON.parse(run.stdout));
  const singleUser = projects.find((project) => project.name === "single-user");
  expect(singleUser, run.transcript).toBeDefined();
  expect(singleUser?.baseURL).toBe(selected.baseURL);
  expect(singleUser?.webServerUrl).toBe(selected.baseURL);
  expect(singleUser?.devClient).toBe(selected.devClient !== undefined);
  // The switch is single-user's alone, phone lane included: the set of auth MODES it moves is one, however many
  // projects ride on that mode; every other mode keeps the server's bundle as its document.
  const devClientModes = projects.filter((project) => project.devClient).map((project) => project.authMode);
  expect(new Set(devClientModes)).toEqual(new Set(selected.devClient === undefined ? [] : ["single-user"]));
  expect(projects.some((project) => project.authMode === "single-user")).toBe(true);
});
