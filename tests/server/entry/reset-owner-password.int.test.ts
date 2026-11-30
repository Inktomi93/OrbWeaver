// The operator's recovery for a forgotten `local` owner password, run as a process beside a live server, the way
// `docker compose exec` runs it in the container. It reads the session secret from the data dir's keyfile, as a shell
// in the container sees it; sets a generated password; signs the owner out; and writes the password to an owner-only
// file it never prints. It refuses a box it cannot serve without writing anything.
// @subject packages/server/src/entry/reset-owner-password.ts
// @subject packages/server/src/domain/sessions/verbs/reset-owner-password.ts
import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { platform } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { AUTH_MODE_KEY, authMeSchema, CSRF_HEADER, OWNER_HANDLES_KEY } from "@orb/contracts/identity";
import { ENV_NO_FILE_KEY } from "@orb/kit/env-file";
import { SERVER_NODE_FLAGS } from "@orb/server/entry/node-flags";
import { DATA_LAYOUT_DIRS, DB_FILE_NAME, INITIAL_PASSWORD_FILE_NAME, SECRET_FILE_NAMES } from "@orb/server/foundation/data-layout";
import { LOCAL_INITIAL_PASSWORD_ENV } from "@orb/server/foundation/env/record";
import { expect, test } from "@orb/testkit/node";
import { cookieHeader } from "@orb/testkit/node/auth";
import { freeLoopbackPort } from "@orb/testkit/node/helpers";
import { processEnvValue } from "@orb/tooling/floor/process/process-env";
import { OWNER_PASSWORD_RESET_ENTRY_REL, SERVER_ENTRY_REL } from "@orb/tooling/floor/process/server-entry";
import { onTestFinished } from "vitest";

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const LISTENING = "boot: listening";
const EXIT_REFUSED = 1;
const OWNER_HANDLE = "recovery-owner";
const FORGOTTEN_PASSWORD = "recovery-forgotten-password";
const OWNER_ONLY = 0o600;
const PERMISSION_SPACE = 0o1000;
const POSIX_MODES = platform() !== "win32";

function baseEnv(dataDir: string, mode: string): NodeJS.ProcessEnv {
  return {
    ["PATH"]: processEnvValue("PATH"),
    ["HOME"]: processEnvValue("HOME"),
    [ENV_NO_FILE_KEY]: "1",
    ["DATA_DIR"]: dataDir,
    ["LOCAL_LIGHT_PREFETCH"]: "off",
    ["CORPUS_AUTOINDEX"]: "false",
    ["EGRESS_FIREWALL"]: "false",
    ["LOG_LEVEL"]: "info",
    [AUTH_MODE_KEY]: mode,
    [OWNER_HANDLES_KEY]: OWNER_HANDLE,
  };
}

/** Boot the real server over `dataDir` with the password its owner later forgets; it stops when the case ends. */
async function liveServer(dataDir: string): Promise<{ readonly origin: string }> {
  const port = await freeLoopbackPort();
  const child: ChildProcess = spawn(process.execPath, [...SERVER_NODE_FLAGS, join(REPO_ROOT, SERVER_ENTRY_REL)], {
    env: { ...baseEnv(dataDir, "local"), ["PORT"]: String(port), [LOCAL_INITIAL_PASSWORD_ENV]: FORGOTTEN_PASSWORD },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const exited = once(child, "exit");
  onTestFinished(async () => {
    child.kill("SIGKILL");
    await exited;
  });
  let output = "";
  const listening = Promise.withResolvers<void>();
  const capture = (chunk: Buffer): void => {
    output += chunk.toString();
    if (output.includes(LISTENING)) {
      listening.resolve();
    }
  };
  child.stdout?.on("data", capture);
  child.stderr?.on("data", capture);
  expect(await Promise.race([listening.promise.then(() => "listening"), exited.then(() => "exited")]), output).toBe("listening");
  return { origin: `http://127.0.0.1:${String(port)}` };
}

/** Run the reset the way an operator does, from the app's working directory with the container's own env. */
async function runReset(dataDir: string, mode = "local"): Promise<{ readonly code: number | null; readonly output: string }> {
  const child = spawn(process.execPath, [join(REPO_ROOT, OWNER_PASSWORD_RESET_ENTRY_REL)], {
    cwd: REPO_ROOT,
    env: baseEnv(dataDir, mode),
    stdio: ["ignore", "pipe", "pipe"],
  });
  const closed = once(child, "close");
  let output = "";
  child.stdout.on("data", (chunk: Buffer) => {
    output += chunk.toString();
  });
  child.stderr.on("data", (chunk: Buffer) => {
    output += chunk.toString();
  });
  await closed;
  return { code: child.exitCode, output };
}

async function login(origin: string, password: string): Promise<{ readonly status: number; readonly cookie: string }> {
  const response = await fetch(`${origin}/api/auth/login`, {
    method: "POST",
    headers: { [CSRF_HEADER]: "1" },
    body: new URLSearchParams({ handle: OWNER_HANDLE, password }),
  });
  await response.arrayBuffer();
  return { status: response.status, cookie: cookieHeader(response) };
}

async function signedInHandle(origin: string, cookie: string): Promise<string | null> {
  const response = await fetch(`${origin}/api/auth/me`, { headers: { cookie } });
  return authMeSchema.parse(await response.json()).handle;
}

test("the reset beside a live server sets a new owner password, ends the old one and its session, and never prints it", { tags: "slow" }, async ({
  importStagingDir,
}) => {
  const { origin } = await liveServer(importStagingDir);
  const old = await login(origin, FORGOTTEN_PASSWORD);
  expect(old.status).toBe(200);
  expect(await signedInHandle(origin, old.cookie)).toBe(OWNER_HANDLE);

  const reset = await runReset(importStagingDir);
  expect(reset.code, reset.output).toBe(0);
  const passwordFile = join(importStagingDir, DATA_LAYOUT_DIRS.secrets, INITIAL_PASSWORD_FILE_NAME);
  const password = (await readFile(passwordFile, "utf8")).trim();
  expect(password).not.toBe(FORGOTTEN_PASSWORD);
  expect(reset.output).toContain(passwordFile);
  expect(reset.output).not.toContain(password);
  // Windows reports no group or other bits, so only a POSIX file mode can show the file is the owner's alone.
  expect(POSIX_MODES ? (await stat(passwordFile)).mode % PERMISSION_SPACE : OWNER_ONLY).toBe(OWNER_ONLY);

  expect(await signedInHandle(origin, old.cookie)).toBeNull();
  expect((await login(origin, FORGOTTEN_PASSWORD)).status).toBe(401);
  const recovered = await login(origin, password);
  expect(recovered.status).toBe(200);
  expect(await signedInHandle(origin, recovered.cookie)).toBe(OWNER_HANDLE);
});

// Without the session keyfile no hash could match the server's, so the reset stops before it opens the database.
test("the reset refuses a database whose session keyfile is gone and writes nothing", { tags: "slow" }, async ({ importStagingDir }) => {
  const database = join(importStagingDir, DATA_LAYOUT_DIRS.db, DB_FILE_NAME);
  await mkdir(dirname(database), { recursive: true });
  await writeFile(database, "");
  const reset = await runReset(importStagingDir);
  expect(reset.code, reset.output).toBe(EXIT_REFUSED);
  expect(reset.output).toContain(join(importStagingDir, DATA_LAYOUT_DIRS.secrets, SECRET_FILE_NAMES.sessionSecret));
  expect((await stat(database)).size).toBe(0);
  expect(existsSync(join(importStagingDir, DATA_LAYOUT_DIRS.secrets, INITIAL_PASSWORD_FILE_NAME))).toBe(false);
});

test("the reset refuses a directory that holds no database and creates none", { tags: "slow" }, async ({ importStagingDir }) => {
  const reset = await runReset(importStagingDir);
  expect(reset.code, reset.output).toBe(EXIT_REFUSED);
  const database = join(importStagingDir, DATA_LAYOUT_DIRS.db, DB_FILE_NAME);
  expect(reset.output).toContain(database);
  expect(existsSync(database)).toBe(false);
  expect(existsSync(join(importStagingDir, DATA_LAYOUT_DIRS.secrets, INITIAL_PASSWORD_FILE_NAME))).toBe(false);
});

test("the reset refuses a sign-in mode that uses no owner password", { tags: "slow" }, async ({ importStagingDir }) => {
  const reset = await runReset(importStagingDir, "single-user");
  expect(reset.code, reset.output).toBe(EXIT_REFUSED);
  expect(reset.output).toContain(`${AUTH_MODE_KEY}=single-user`);
  expect(existsSync(join(importStagingDir, DATA_LAYOUT_DIRS.db, DB_FILE_NAME))).toBe(false);
});
