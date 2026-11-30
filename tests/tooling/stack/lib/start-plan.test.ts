// Every DECISION `pnpm start` makes (tooling/src/stack/lib/start-plan.ts, through the tool front door):
// the build decision, the single-user AUTH_FALLBACK fill, the spawn-plan reuse and the banner. The
// platform-parameterised pnpm resolution is the platform module's, proven in tests/tooling/floor/host/platform.test.ts.
//
// WHY THIS IS THE PROOF AND NOT A LIVE DRIVE: booting the real thing binds the operator's :8788 (the same
// refusal `tests/tooling/stack/index.test.ts` records for `stack up prod`), and the answers that matter
// most here are for macOS and WINDOWS — platforms this box does not have. Every platform-sensitive answer
// is therefore a value computed from `{platform, env}`. A macOS/Windows boot remains unverified by construction.
import { join } from "node:path";
import { parseEnv } from "node:util";
import type { AuthMode } from "@orb/contracts/identity";
import {
  AUTH_FALLBACK_FILL_KEY,
  AUTH_FALLBACK_KEY,
  AUTH_MODE_KEY,
  AUTH_MODES,
  BIND_HOST_KEY,
  LOOPBACK_BIND_HOST,
  OWNER_FALLBACK,
  SETUP_COMMAND,
  SIGN_IN_TARGET_MODES,
} from "@orb/contracts/identity";
import { ALLOWED_HOSTS_KEY } from "@orb/kit/allowed-hosts";
import { ENV_FROM_FILE_KEY, ENV_NO_OVERRIDE_KEY } from "@orb/kit/env-file";
import { shortCommit, UNKNOWN_COMMIT } from "@orb/kit/version-identity";
import { SERVER_NODE_FLAGS } from "@orb/server/entry/node-flags";
import { exportsOwnerFallback, OPENROUTER_API_KEY_ENV } from "@orb/server/foundation/env/record";
import { expect, test } from "@orb/testkit/tooling";
import { OWNER_PASSWORD_RESET_ENTRY_REL, SERVER_ENTRY_REL } from "@orb/tooling/floor/process/server-entry";
import type { StartLaunch } from "../../../../tooling/src/stack/index.ts";
import {
  decideStartBuild,
  decideStartBundle,
  effectiveAuthMode,
  OPEN_BROWSER_KEY,
  ownerPasswordResetPlan,
  PORT_ENV,
  parseStartArgv,
  restateFileEnv,
  singleUserFallbackEnv,
  startBannerLines,
  startBrowser,
  startLaunch,
  startSpawnPlan,
} from "../../../../tooling/src/stack/index.ts";

/** Env NAMES are SCREAMING_SNAKE, which is not a camelCase identifier — so every fixture env is built from
 *  key/value TUPLES rather than an object literal (the house idiom, lib/spawn-plan.ts's NODE_ENV). */
function env(...pairs: readonly (readonly [string, string])[]): Readonly<Record<string, string>> {
  return Object.fromEntries(pairs);
}

const FRESH = { state: "fresh", message: "client bundle is newer than client/ui source" } as const;
const STALE = { state: "stale", message: "client bundle is OLDER than client/ui source" } as const;
const MISSING = { state: "missing", message: "no packages/client/dist/index.html" } as const;

test("argv: no flags is auto, --build forces, --no-build skips, anything else is misuse", () => {
  expect(parseStartArgv([])).toEqual({ ok: true, invocation: { build: "auto", setup: false, port: null, share: false } });
  expect(parseStartArgv(["--build"])).toEqual({ ok: true, invocation: { build: "force", setup: false, port: null, share: false } });
  expect(parseStartArgv(["--no-build"])).toEqual({ ok: true, invocation: { build: "skip", setup: false, port: null, share: false } });
  const bad = parseStartArgv(["--prod"]);
  expect(bad.ok).toBe(false);
  expect(bad.ok ? "" : bad.error).toContain("--prod");
});

test("argv: --setup asks again, and --port takes one TCP port as the next word or after =", () => {
  expect(parseStartArgv(["--setup"])).toEqual({ ok: true, invocation: { build: "auto", setup: true, port: null, share: false } });
  expect(parseStartArgv(["--port", "9000", "--no-build"])).toEqual({ ok: true, invocation: { build: "skip", setup: false, port: 9000, share: false } });
  expect(parseStartArgv(["--port=9001", "--setup"])).toEqual({ ok: true, invocation: { build: "auto", setup: true, port: 9001, share: false } });
  for (const bad of [["--port"], ["--port", "--setup"], ["--port=0"], ["--port", "65536"], ["--port=eighty"]]) {
    expect(parseStartArgv(bad).ok).toBe(false);
  }
});

test("argv: --reset-owner-password runs the owner-password reset alone, and refuses any launch flag beside it", () => {
  expect(parseStartArgv(["--reset-owner-password"])).toEqual({ ok: true, resetOwnerPassword: true });
  for (const bad of [
    ["--reset-owner-password", "--setup"],
    ["--share", "--reset-owner-password"],
    ["--reset-owner-password", "--reset-owner-password"],
  ]) {
    expect(parseStartArgv(bad)).toEqual({ ok: false, error: expect.stringMatching(/--reset-owner-password takes no other argument/u) });
  }
});

test("the owner-password reset runs the server package's reset entry from the repo root, under the server's NODE_ENV", () => {
  const plan = ownerPasswordResetPlan({
    repoRoot: "/repo",
    nodePath: "/usr/bin/node",
    baseEnv: { ["PATH"]: "/bin", ["NODE_ENV"]: "development", ["UNSET"]: undefined },
  });
  expect(plan).toEqual({
    command: "/usr/bin/node",
    args: [join("/repo", OWNER_PASSWORD_RESET_ENTRY_REL)],
    cwd: "/repo",
    env: { ["PATH"]: "/bin", ["NODE_ENV"]: "production" },
  });
});

test("a --port override wins over .env for this launch only, and every other .env value still wins over the shell", () => {
  const fileEnv = env([PORT_ENV, "8788"], [AUTH_MODE_KEY, "local"]);
  const ambient = env([AUTH_MODE_KEY, "single-user"], ["PATH", "/bin"]);
  const overlay = restateFileEnv(fileEnv, env(["PORT", "9000"]));
  const plan = startSpawnPlan({ repoRoot: "/repo", nodePath: "/usr/bin/node", baseEnv: ambient, launchEnv: overlay, logPath: "/l" });
  // The server loads .env with override:true unless ORB_ENV_NO_OVERRIDE is set; the overlay turns that off
  // and restates the file's values on the child env, so the only value that changes is the port.
  expect(plan.env["PORT"]).toBe("9000");
  expect(plan.env[AUTH_MODE_KEY]).toBe("local");
  expect(plan.env[ENV_NO_OVERRIDE_KEY]).toBeDefined();
  expect(plan.env["PATH"]).toBe("/bin");
  // The keys it restated from the file, and only those: an overridden key came from the flag, not the file.
  expect(plan.env[ENV_FROM_FILE_KEY]).toBe(AUTH_MODE_KEY);
});

test("the build decision: a missing or stale bundle builds itself, a fresh one is skipped, and the flags win both ways", () => {
  expect(decideStartBuild(MISSING, "auto").run).toBe(true);
  expect(decideStartBuild(STALE, "auto").run).toBe(true);
  expect(decideStartBuild(FRESH, "auto").run).toBe(false);
  // --build forces even when nothing changed; --no-build skips even when the bundle is MISSING (the
  // caller then refuses at boot rather than building behind a flag that said not to).
  expect(decideStartBuild(FRESH, "force").run).toBe(true);
  expect(decideStartBuild(MISSING, "skip").run).toBe(false);
});

test("the build decision always says WHY, so the one printed line is never a bare verb", () => {
  expect(decideStartBuild(MISSING, "auto").reason).toContain("packages/client/dist/index.html");
  expect(decideStartBuild(FRESH, "auto").reason).toContain("up to date");
  expect(decideStartBuild(MISSING, "skip").reason).toContain("--no-build");
});

const RELEASE_COMMIT = "a".repeat(40);
const OTHER_COMMIT = "b".repeat(40);

test("a prebuilt bundle stamped with the checkout's commit serves the launch with no build tools, and only that commit", () => {
  const lean = { stampCommit: RELEASE_COMMIT, checkoutCommit: RELEASE_COMMIT, buildTools: false };
  expect(decideStartBundle(lean, "auto").kind).toBe("prebuilt");
  expect(decideStartBundle(lean, "skip").kind).toBe("prebuilt");
  // Control: the same lean install one commit later has a bundle that no longer matches its source.
  const moved = decideStartBundle({ ...lean, checkoutCommit: OTHER_COMMIT }, "auto");
  expect(moved.kind).toBe("refused");
  expect(moved.kind === "refused" ? moved.reason : "").toContain(shortCommit(RELEASE_COMMIT));
  expect(moved.kind === "refused" ? moved.reason : "").toContain(shortCommit(OTHER_COMMIT));
  // Two unreadable commits are not a match: a checkout that cannot name its commit trusts no stamp.
  expect(decideStartBundle({ stampCommit: UNKNOWN_COMMIT, checkoutCommit: UNKNOWN_COMMIT, buildTools: false }, "auto").kind).toBe("refused");
});

test("without a matching bundle, build tools hand over to the build decision and their absence refuses the launch", () => {
  expect(decideStartBundle({ stampCommit: null, checkoutCommit: RELEASE_COMMIT, buildTools: true }, "auto").kind).toBe("build");
  expect(decideStartBundle({ stampCommit: OTHER_COMMIT, checkoutCommit: RELEASE_COMMIT, buildTools: true }, "auto").kind).toBe("build");
  expect(decideStartBundle({ stampCommit: null, checkoutCommit: RELEASE_COMMIT, buildTools: false }, "auto").kind).toBe("refused");
});

test("with the build tools installed a matching stamp proves nothing, so the source's freshness decides", () => {
  expect(decideStartBundle({ stampCommit: RELEASE_COMMIT, checkoutCommit: RELEASE_COMMIT, buildTools: true }, "auto").kind).toBe("build");
});

test("--no-build on a lean install without a matching bundle boots what is there instead of refusing", () => {
  expect(decideStartBundle({ stampCommit: OTHER_COMMIT, checkoutCommit: RELEASE_COMMIT, buildTools: false }, "skip").kind).toBe("build");
  expect(decideStartBundle({ stampCommit: OTHER_COMMIT, checkoutCommit: RELEASE_COMMIT, buildTools: false }, "auto").kind).toBe("refused");
});

test("--build builds over a matching bundle when the tools are there, and refuses when they are not", () => {
  expect(decideStartBundle({ stampCommit: RELEASE_COMMIT, checkoutCommit: RELEASE_COMMIT, buildTools: true }, "force").kind).toBe("build");
  expect(decideStartBundle({ stampCommit: RELEASE_COMMIT, checkoutCommit: RELEASE_COMMIT, buildTools: false }, "force").kind).toBe("refused");
});

test("single-user with no AUTH_FALLBACK gets `owner` on the CHILD env — the value docker/entrypoint.sh job 2 also states", () => {
  // AUTH_MODE unset ⇒ the schema default is single-user, so the bare-metal default is filled too. Since
  // #2406 this RESTATES what the env schema resolves for the mode rather than rescuing a boot fatal; the
  // launcher keeps it so `startPostureLine` can name the posture from a value it can actually see.
  const fill = env([AUTH_FALLBACK_KEY, OWNER_FALLBACK], [AUTH_FALLBACK_FILL_KEY, OWNER_FALLBACK]);
  expect(singleUserFallbackEnv({}, {})).toEqual(fill);
  expect(singleUserFallbackEnv(env([AUTH_MODE_KEY, "single-user"]), {})).toEqual(fill);
});

// The in-app switch to password sign-in refuses a shell's owner fallback, which would outlive its restart, and must
// never refuse the launcher's own fill, which the next spawn drops.
test("the server reads the launcher's single-user fill as no export, and a shell's owner fallback as one", () => {
  const justMe = env(["PATH", "/bin"]);
  expect(exportsOwnerFallback(plannedFrom("", false, justMe).plan.env)).toBe(false);
  expect(exportsOwnerFallback(plannedFrom("", false, env(...Object.entries(justMe), [AUTH_FALLBACK_KEY, OWNER_FALLBACK])).plan.env)).toBe(true);
});

test("an EXPLICIT fallback is never overwritten — including `deny`, from either .env or the shell", () => {
  expect(singleUserFallbackEnv(env([AUTH_FALLBACK_KEY, "deny"]), {})).toEqual({});
  expect(singleUserFallbackEnv({}, env([AUTH_FALLBACK_KEY, "deny"]))).toEqual({});
  expect(singleUserFallbackEnv({}, env([AUTH_FALLBACK_KEY, "owner"]))).toEqual({});
});

test("a non-single-user mode is left alone — local/oidc have their own credentials and the fallback is not theirs", () => {
  expect(singleUserFallbackEnv(env([AUTH_MODE_KEY, "local"]), {})).toEqual({});
  expect(singleUserFallbackEnv({}, env([AUTH_MODE_KEY, "oidc"]))).toEqual({});
  // `.env` wins over the shell — foundation/env loads the file with override:true.
  expect(effectiveAuthMode(env([AUTH_MODE_KEY, "local"]), env([AUTH_MODE_KEY, "single-user"]))).toBe("local");
  expect(singleUserFallbackEnv(env([AUTH_MODE_KEY, "local"]), env([AUTH_MODE_KEY, "single-user"]))).toEqual({});
});

test("the spawn is the SHARED prod plan — same argv and cwd, NODE_ENV=production, plus the fallback", () => {
  const plan = startSpawnPlan({
    repoRoot: "/repo",
    nodePath: "/usr/bin/node",
    baseEnv: env(["PATH", "/bin"]),
    launchEnv: env([AUTH_FALLBACK_KEY, "owner"]),
    logPath: "/repo/.cache/stack/prod.log",
  });
  // Asserted against the SHARED constant, never a second literal: a fork of the prod spawn is the defect
  // this test exists to catch (`buildProdSpawnPlan` is the one home — there is no server build step).
  expect(plan.args).toEqual([...SERVER_NODE_FLAGS, `/repo/${SERVER_ENTRY_REL}`]);
  expect(plan.command).toBe("/usr/bin/node");
  expect(plan.cwd).toBe("/repo");
  expect(plan.env["NODE_ENV"]).toBe("production");
  expect(plan.env[AUTH_FALLBACK_KEY]).toBe("owner");
});

test("with no fallback to fill, the child env carries no AUTH_FALLBACK at all", () => {
  const plan = startSpawnPlan({ repoRoot: "/repo", nodePath: "/usr/bin/node", baseEnv: {}, launchEnv: {}, logPath: "/l" });
  expect(plan.env[AUTH_FALLBACK_KEY]).toBeUndefined();
});

test("the banner is five short lines: the URL, who can log in, how to let another device in, and Ctrl-C", () => {
  const lines = startBannerLines({ port: 8788, mode: "single-user", fallbackFilled: true, share: false }).filter((line) => line !== "");
  expect(lines).toHaveLength(4);
  expect(lines[0]).toContain("http://localhost:8788");
  expect(lines[1]).toContain("loopback only");
  expect(lines[2]).toContain(SETUP_COMMAND);
  expect(lines[3]).toContain("Ctrl-C");
});

test("the banner tells a local-mode operator to sign in, and never claims an AUTH_FALLBACK it did not set", () => {
  const local = startBannerLines({ port: 3000, mode: "local", fallbackFilled: false, share: false }).join("\n");
  expect(local).toContain("http://localhost:3000");
  expect(local).not.toContain("AUTH_FALLBACK=owner");
  const ownFallback = startBannerLines({ port: 8788, mode: "single-user", fallbackFilled: false, share: false }).join("\n");
  expect(ownFallback).toContain("your own AUTH_FALLBACK");
});

test("a login mode already lets other devices in, so its banner never sends the operator back to setup", () => {
  for (const mode of SIGN_IN_TARGET_MODES) {
    const lines = startBannerLines({ port: 3000, mode, fallbackFilled: false, share: false }).filter((line) => line !== "");
    expect(lines.join("\n")).not.toContain(SETUP_COMMAND);
    expect(lines).toHaveLength(4);
  }
});

test("the browser setting in .env wins over the shell, and an empty one is on", () => {
  const offInShell = env([OPEN_BROWSER_KEY, "off"]);
  expect(startBrowser({ interactive: true, fileEnv: parseEnv(`${OPEN_BROWSER_KEY}=on\n`), ambient: offInShell })).toEqual({ kind: "open" });
  expect(startBrowser({ interactive: true, fileEnv: parseEnv(`${OPEN_BROWSER_KEY}=off\n`), ambient: env([OPEN_BROWSER_KEY, "on"]) })).toEqual({
    kind: "skip",
  });
  expect(startBrowser({ interactive: true, fileEnv: {}, ambient: offInShell })).toEqual({ kind: "skip" });
  expect(startBrowser({ interactive: true, fileEnv: parseEnv(`${OPEN_BROWSER_KEY}=\n`), ambient: {} })).toEqual({ kind: "open" });
});

test("a start over SSH opens no browser: the terminal is on another machine, and so is the person", () => {
  for (const key of ["SSH_CONNECTION", "SSH_TTY"]) {
    expect(startBrowser({ interactive: true, fileEnv: {}, ambient: env([key, "10.0.0.2 51000 10.0.0.1 22"]) }), key).toEqual({ kind: "skip" });
  }
  expect(startBrowser({ interactive: true, fileEnv: {}, ambient: env(["SSH_CONNECTION", ""]) })).toEqual({ kind: "open" });
});

/** `pnpm start --share`'s launch from a `.env` text, the way ops/start.ts builds each spawn. */
function launchFrom(text: string, share: boolean, ambient = env(["PATH", "/bin"], [AUTH_MODE_KEY, "oidc"])): StartLaunch {
  return startLaunch({
    repoRoot: "/repo",
    nodePath: "/usr/bin/node",
    fileEnv: parseEnv(text),
    ambient,
    invocation: { build: "skip", setup: false, port: null, share },
    logPath: "/l",
  });
}

/** {@link launchFrom} for a case whose launch must be planned; a refusal fails the case with its reason. */
function plannedFrom(...args: Parameters<typeof launchFrom>): Extract<StartLaunch, { kind: "launch" }> {
  const launch = launchFrom(...args);
  if (launch.kind === "refused") {
    throw new Error(`the launch was refused: ${launch.reason}`);
  }
  return launch;
}

test("argv: --share asks for a shared launch, alone or beside the other flags", () => {
  expect(parseStartArgv(["--share"])).toEqual({ ok: true, invocation: { build: "auto", setup: false, port: null, share: true } });
  expect(parseStartArgv(["--no-build", "--share", "--port=9001"])).toEqual({ ok: true, invocation: { build: "skip", setup: false, port: 9001, share: true } });
});

test("--share on a just-me file restates .env, switches to local with a quick relay, and pins the bind to loopback", () => {
  const file = "PORT=8788\nAUTH_MODE=single-user\nOPENROUTER_API_KEY=sk-or-abc\n";
  const launch = plannedFrom(file, true);
  // Every .env value rides the child env with the file's override off, so the file still wins over the shell.
  expect(launch.plan.env[ENV_NO_OVERRIDE_KEY]).toBe("1");
  expect(launch.plan.env["PORT"]).toBe("8788");
  expect(launch.plan.env[OPENROUTER_API_KEY_ENV]).toBe("sk-or-abc");
  expect(launch.plan.env[AUTH_MODE_KEY]).toBe("local");
  expect(launch.plan.env["SHARE_RELAY"]).toBe("quick");
  expect(launch.plan.env[BIND_HOST_KEY]).toBe(LOOPBACK_BIND_HOST);
  // `local` refuses the single-user fill at boot, and a relay host never goes into ALLOWED_HOSTS.
  expect(launch.plan.env[AUTH_FALLBACK_KEY]).toBeUndefined();
  expect(launch.plan.env[ALLOWED_HOSTS_KEY]).toBeUndefined();
  expect(launch.mode).toBe("local");
  expect(launch.fallbackFilled).toBe(false);
  // An empty file under a bare shell is just-me too: the schema default mode is single-user. A shell export of a login
  // mode is the box's mode when the file names none, so that box is a network box and keeps its bind.
  expect(plannedFrom("", true, env(["PATH", "/bin"])).plan.env[BIND_HOST_KEY]).toBe(LOOPBACK_BIND_HOST);
  expect(plannedFrom("", true, env(["PATH", "/bin"], [AUTH_MODE_KEY, "local"])).plan.env[BIND_HOST_KEY]).toBeUndefined();
});

test("--share on a network file keeps its own BIND_HOST and ALLOWED_HOSTS exactly as the file says", () => {
  const pinned = plannedFrom("AUTH_MODE=local\nBIND_HOST=192.168.1.5\nALLOWED_HOSTS=orb.lan\n", true);
  expect(pinned.plan.env[BIND_HOST_KEY]).toBe("192.168.1.5");
  expect(pinned.plan.env[ALLOWED_HOSTS_KEY]).toBe("orb.lan");
  expect(pinned.plan.env[AUTH_MODE_KEY]).toBe("local");
  expect(pinned.plan.env["SHARE_RELAY"]).toBe("quick");
  // A network file with no BIND_HOST keeps the server's own default bind.
  expect(plannedFrom("AUTH_MODE=local\n", true).plan.env[BIND_HOST_KEY]).toBeUndefined();
});

// An SSO box already signs people in its own way, and a relay breaks that way: a random relay name is never an OIDC
// redirect address, and a same-host relay would reach a forward-header box as a trusted loopback peer. The table is
// keyed by the production mode union, so a new mode fails to compile until a case says how `--share` answers it.
const SHARED = { kind: "launch", plan: { env: expect.objectContaining(env(["SHARE_RELAY", "quick"])) } };
const REFUSED = { kind: "refused", reason: expect.stringContaining("--share") };
const SHARE_ANSWER: Readonly<Record<AuthMode, typeof SHARED | typeof REFUSED>> = {
  "single-user": SHARED,
  local: SHARED,
  oidc: REFUSED,
  "forward-header": REFUSED,
};

test("--share on an oidc or forward-header box, from the file or the shell, is a refusal with no plan; every other box shares", () => {
  const bareShell = env(["PATH", "/bin"]);
  for (const mode of AUTH_MODES) {
    expect(launchFrom(`AUTH_MODE=${mode}\n`, true, bareShell), `${mode} in .env`).toMatchObject(SHARE_ANSWER[mode]);
    expect(launchFrom("", true, env(["PATH", "/bin"], [AUTH_MODE_KEY, mode])), `${mode} in the shell`).toMatchObject(SHARE_ANSWER[mode]);
    // The same box started without --share is never refused.
    expect(launchFrom(`AUTH_MODE=${mode}\n`, false, bareShell).kind, mode).toBe("launch");
  }
});

test("control: a plain start leaves the env to the file", () => {
  const plain = plannedFrom("# mine\r\nPORT=8788\r\nAUTH_MODE=single-user\r\n", false);
  for (const key of [ENV_NO_OVERRIDE_KEY, "SHARE_RELAY", BIND_HOST_KEY, "PORT"]) {
    expect(plain.plan.env[key], key).toBeUndefined();
  }
  expect(plain.plan.env[AUTH_MODE_KEY]).toBe("oidc");
  expect(plain.mode).toBe("single-user");
});
