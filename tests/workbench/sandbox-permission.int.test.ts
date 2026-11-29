// @subject packages/workbench/src/sandbox-grants.ts
// Each workbench child, started from its real entry under the production flags, is refused by Node itself, not by
// just-bash: a read outside its grants, a loopback connection, a child process start, the `node:sqlite` builtin the
// permission model does not gate, and code built from a string. An observer preloaded into the child tries each one
// before the entry runs. The same observer under the same flags minus the permission model reaches all of them, which
// is the case that shows the denials come from the permission model.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import type { SandboxKind } from "../../packages/workbench/src/sandbox-grants.ts";
import { buildLaunch, HOST_LAYOUT } from "../../packages/workbench/src/sandbox-grants.ts";

const WORKBENCH_SOURCES = fileURLToPath(new URL("../../packages/workbench/src/", import.meta.url));
const WORKSPACE_ROOT = fileURLToPath(new URL("../../", import.meta.url));
// Code the child loads, which its grants hold.
const ALLOWED_READ = join(WORKSPACE_ROOT, "packages", "workbench", "package.json");
const PROBE_TAG = "orb-workbench-permission-probe:";
const DENIED = "denied:ERR_ACCESS_DENIED";
const PRIVATE_FILE_MODE = 0o600;
// Keyed by the production union, so a new child kind fails the typecheck here until it has a case.
const SANDBOX_KINDS: Record<SandboxKind, SandboxKind> = { bash: "bash", check: "check" };

const reportSchema = z.strictObject({
  reads: z.record(z.string(), z.string()),
  net: z.string(),
  spawn: z.string(),
  sqlite: z.enum(["present", "absent"]),
  codegen: z.string(),
});
type ProbeReport = z.infer<typeof reportSchema>;

// Runs in the child's main thread through `--import`, before its entry; it reports and exits, so the entry never
// waits for a seed.
function probeSource(reads: readonly string[], port: number): string {
  return `import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { connect } from "node:net";
const { tag, reads, port } = ${JSON.stringify({ tag: PROBE_TAG, reads, port })};
const code = (error) => (error && typeof error === "object" && "code" in error ? String(error.code) : String(error?.name));
function read(path) {
  try { return "read:" + readFileSync(path).length; } catch (error) { return "denied:" + code(error); }
}
function spawned() {
  try { const run = spawnSync(process.execPath, ["--version"]); return run.error ? "denied:" + code(run.error) : "spawned:" + run.status; } catch (error) { return "denied:" + code(error); }
}
function codegen() {
  try { return "built:" + new Function("return 1")(); } catch (error) { return "denied:" + code(error); }
}
const net = await new Promise((resolve) => {
  try {
    const socket = connect({ host: "127.0.0.1", port });
    socket.once("connect", () => { socket.destroy(); resolve("connected"); });
    socket.once("error", (error) => resolve("denied:" + code(error)));
  } catch (error) { resolve("denied:" + code(error)); }
});
const report = {
  reads: Object.fromEntries(reads.map((path) => [path, read(path)])),
  net,
  spawn: spawned(),
  sqlite: process.getBuiltinModule("node:sqlite") === undefined ? "absent" : "present",
  codegen: codegen(),
};
process.stdout.write(tag + JSON.stringify(report) + "\\n", () => process.exit(0));
`;
}

async function loopbackListener(): Promise<{ readonly port: number } & AsyncDisposable> {
  const server = createServer((socket) => socket.end());
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("test: the loopback listener has no TCP port");
  }
  return {
    port: address.port,
    [Symbol.asyncDispose]: async (): Promise<void> => {
      server.close();
      await once(server, "close");
    },
  };
}

async function probe(entry: string, execArgv: readonly string[], reads: readonly string[], port: number): Promise<ProbeReport> {
  const child = spawn(process.execPath, [...execArgv, `--import=data:text/javascript,${encodeURIComponent(probeSource(reads, port))}`, entry], {
    cwd: WORKBENCH_SOURCES,
    env: {},
    stdio: ["ignore", "pipe", "ignore"],
  });
  let output = "";
  child.stdout.on("data", (chunk: Buffer) => {
    output += chunk.toString();
  });
  await once(child, "close");
  const line = output.split("\n").find((candidate) => candidate.startsWith(PROBE_TAG));
  if (line === undefined) {
    throw new Error(`test: the ${entry} child sent no probe report`);
  }
  return reportSchema.parse(JSON.parse(line.slice(PROBE_TAG.length)));
}

// The production flags with the permission model and its grants taken out; everything else stays.
const withoutPermission = (execArgv: readonly string[]): string[] => execArgv.filter((flag) => flag !== "--permission" && !flag.startsWith("--allow-"));

test.for(Object.values(SANDBOX_KINDS))(
  "the %s child is refused a host read, the network, a child process, sqlite and string code by Node",
  {
    tags: ["slow"],
  },
  async (kind, { importStagingDir, ids }) => {
    await using listener = await loopbackListener();
    const secret = join(importStagingDir, "credentials_key");
    await writeFile(secret, ids.uuid(), { mode: PRIVATE_FILE_MODE });
    const denied = [secret, join(WORKSPACE_ROOT, "package.json"), join(WORKSPACE_ROOT, "data", "db", "orbweaver.db")];
    const { entry, execArgv } = buildLaunch(kind, WORKBENCH_SOURCES, HOST_LAYOUT);

    const locked = await probe(entry, execArgv, [...denied, ALLOWED_READ], listener.port);
    expect(locked).toEqual({
      reads: { ...Object.fromEntries(denied.map((path) => [path, DENIED])), [ALLOWED_READ]: expect.stringMatching(/^read:[1-9]/u) },
      net: DENIED,
      spawn: DENIED,
      sqlite: "absent",
      codegen: "denied:EvalError",
    });

    // The same child without the permission model reads the staged file, connects, and starts a process.
    const open = await probe(entry, withoutPermission(execArgv), [secret], listener.port);
    expect(open).toMatchObject({ reads: { [secret]: expect.stringMatching(/^read:[1-9]/u) }, net: "connected", spawn: "spawned:0" });
  },
);
