// Every DECISION `pnpm start` makes, pure and platform-parameterised — the portable one-command
// production launcher's half that can be proven without spawning anything (ops/start.ts performs them).
//
// WHY THE PLATFORM IS A PARAMETER: this is the one launcher a stranger on macOS or Windows runs, and
// nobody here has those boxes. Every platform-sensitive answer is a value computed from `{ platform,
// ambient env }` rather than read from the ambient process, so the win32 answer is unit-provable on Linux.

import { join } from "node:path";
import {
  AUTH_FALLBACK_FILL_KEY,
  AUTH_FALLBACK_KEY,
  AUTH_MODE_KEY,
  BIND_HOST_KEY,
  LOOPBACK_BIND_HOST,
  OWNER_FALLBACK,
  SETUP_COMMAND,
  SHARE_MODE_REFUSAL,
} from "@orb/contracts/identity";
import { ENV_FROM_FILE_KEY, ENV_NO_OVERRIDE_KEY } from "@orb/kit/env-file";
import { START_SUPERVISOR, SUPERVISOR_ENV_KEY } from "@orb/kit/supervisor";
import { shortCommit, UNKNOWN_COMMIT } from "@orb/kit/version-identity";
import type { EnvKey } from "@orb/server/foundation/env/record";
import { MAX_TCP_PORT } from "../../floor/host/ports.ts";
import { OWNER_PASSWORD_RESET_ENTRY_REL } from "../../floor/process/server-entry.ts";
import type {
  AnswerParse,
  DistVerdict,
  OwnerPasswordResetPlan,
  PrebuiltBundleFacts,
  ProdSpawnPlan,
  StartBrowser,
  StartBuildDecision,
  StartBuildMode,
  StartBundleDecision,
  StartInvocation,
  StartLaunch,
  StartParse,
} from "../contract/types.ts";
import { currentAudience, currentAuthMode, effectiveAuthMode, PASSWORD_MODE, parsePortAnswer, SINGLE_USER_MODE } from "./setup-plan.ts";
import { buildProdSpawnPlan, CLIENT_DIST_INDEX_REL } from "./spawn-plan.ts";
import { PORT_ENV } from "./stack-plan.ts";

const SETUP_FLAG = "--setup";
const PORT_FLAG = "--port";
const SHARE_FLAG = "--share";
const RESET_OWNER_PASSWORD_FLAG = "--reset-owner-password";

export const START_USAGE = [
  `usage: pnpm start [--build | --no-build] [${SETUP_FLAG}] [${PORT_FLAG} <n>] [${SHARE_FLAG}]`,
  `       pnpm start ${RESET_OWNER_PASSWORD_FLAG}   (a forgotten local owner password: writes a new one under the data folder's secrets/)`,
].join("\n");

/** The server's switch that starts the zero-account relay at boot; the server owns the relay and its host. */
const SHARE_RELAY_KEY = "SHARE_RELAY" satisfies EnvKey;
const SHARE_RELAY_QUICK = "quick";

/** The launcher's own `.env` switch: `off` stops an interactive start opening the app in the browser. The server never
 *  reads it. The file wins over the shell, the precedence the server applies to its own keys. */
export const OPEN_BROWSER_KEY = "OPEN_BROWSER";
const OPEN_BROWSER_ON = "on";
const OPEN_BROWSER_OFF = "off";
/** The variables an SSH server sets in a remote session: a browser opened there would open on the remote machine. */
const SSH_SESSION_KEYS = ["SSH_CONNECTION", "SSH_TTY"] as const;

const BUILD_FLAGS: ReadonlyMap<string, StartBuildMode> = new Map([
  ["--build", "force"],
  ["--no-build", "skip"],
]);

function parsePortFlag(raw: string | undefined): AnswerParse<number> {
  const parsed = raw === undefined || raw === "" ? null : parsePortAnswer(raw, MAX_TCP_PORT);
  return parsed?.ok === true ? parsed : { ok: false, error: `${PORT_FLAG} needs a port from 1 to ${MAX_TCP_PORT}` };
}

/** Parse `pnpm start`'s flags. `--port` takes its value as the next word or after `=`. `--reset-owner-password` starts
 *  no server, so it stands alone. */
export function parseStartArgv(argv: readonly string[]): StartParse {
  if (argv.includes(RESET_OWNER_PASSWORD_FLAG)) {
    return argv.length === 1 ? { ok: true, resetOwnerPassword: true } : { ok: false, error: `${RESET_OWNER_PASSWORD_FLAG} takes no other argument` };
  }
  return parseLaunchArgv(argv);
}

function parseLaunchArgv(argv: readonly string[]): StartParse {
  const rest = argv.flatMap((arg) => (arg.startsWith(`${PORT_FLAG}=`) ? [PORT_FLAG, arg.slice(PORT_FLAG.length + 1)] : [arg]));
  let build: StartBuildMode = "auto";
  let setup = false;
  let port: number | null = null;
  let share = false;
  for (let arg = rest.shift(); arg !== undefined; arg = rest.shift()) {
    const buildMode = BUILD_FLAGS.get(arg);
    if (buildMode !== undefined) {
      build = buildMode;
    } else if (arg === SETUP_FLAG) {
      setup = true;
    } else if (arg === SHARE_FLAG) {
      share = true;
    } else if (arg === PORT_FLAG) {
      const parsed = parsePortFlag(rest.shift());
      if (!parsed.ok) {
        return { ok: false, error: parsed.error };
      }
      port = parsed.value;
    } else {
      return { ok: false, error: `unknown argument ${JSON.stringify(arg)}` };
    }
  }
  return { ok: true, invocation: { build, setup, port, share } };
}

/** Should the client bundle be (re)built before the server boots?
 *
 *  The freshness evidence is `classifyDist`'s — the SAME mtime scan `stack up prod` warns on (dist
 *  index.html vs the newest file under packages/client/src, packages/ui/src, packages/client/public,
 *  packages/client/index.html and vite.config.ts). The DIFFERENCE is what a stranger needs: `stack`
 *  WARNS about a stale bundle and refuses a missing one with a build command to retype, while `start`
 *  just builds it. `--build` forces, `--no-build` skips — including skipping a MISSING bundle, which the
 *  caller then refuses at boot rather than silently building behind a flag that said not to. */
export function decideStartBuild(dist: DistVerdict, mode: StartBuildMode): StartBuildDecision {
  if (mode === "force") {
    return { run: true, reason: "building the client bundle (--build)" };
  }
  if (mode === "skip") {
    return { run: false, reason: `skipping the build (--no-build) — ${dist.message}` };
  }
  if (dist.state === "missing") {
    return { run: true, reason: `building the client bundle — there is no ${CLIENT_DIST_INDEX_REL} yet` };
  }
  if (dist.state === "stale") {
    return { run: true, reason: "building the client bundle — it is older than client/ui source" };
  }
  return { run: false, reason: "client bundle is up to date — skipping the build (--build forces one)" };
}

/** Whether a release's prebuilt client bundle serves this launch, and if not, whether this install can build one.
 *
 *  The bundle is trusted only on a lean install (`pnpm install --prod`) and only when its stamp names the checkout's
 *  own commit: the checkout's source is what a build would read, so a bundle from any other commit could serve a
 *  client that disagrees with the server. Its file times prove nothing, since an unpacked archive keeps the times it
 *  was packed with. With the build tools installed the source may have been edited since, so the build decision's
 *  freshness check runs instead. A lean install without a matching bundle refuses by name instead of starting a build
 *  that fails deep inside vite; `--no-build` never refuses, since it says to boot whatever bundle is there. */
export function decideStartBundle(facts: PrebuiltBundleFacts, mode: StartBuildMode): StartBundleDecision {
  const prebuilt = facts.checkoutCommit !== UNKNOWN_COMMIT && facts.stampCommit === facts.checkoutCommit;
  if (prebuilt && !facts.buildTools && mode !== "force") {
    return { kind: "prebuilt", reason: `client bundle is this release's prebuilt bundle (${shortCommit(facts.checkoutCommit)}) — skipping the build` };
  }
  if (facts.buildTools || mode === "skip") {
    return { kind: "build" };
  }
  return { kind: "refused", reason: `${lacksBundle(facts, mode)}, and this install has no build tools to make one. ${LEAN_INSTALL_REMEDY}` };
}

const LEAN_INSTALL_REMEDY = "Run ./update.sh (update.cmd on Windows) to download this release's bundle, or run `pnpm install` to add the build tools.";

function lacksBundle(facts: PrebuiltBundleFacts, mode: StartBuildMode): string {
  if (mode === "force") {
    return "--build asks for a client build";
  }
  if (facts.stampCommit === null) {
    return "there is no prebuilt client bundle";
  }
  return `the prebuilt client bundle is for ${shortCommit(facts.stampCommit)}, and this checkout is ${shortCommit(facts.checkoutCommit)}`;
}

/** The single-user fallback the container entrypoint also states (docker/entrypoint.sh job 2), stated the
 *  same way for a bare-metal run.
 *
 *  IT IS NO LONGER LOAD-BEARING FOR BOOT, and that is deliberate (#2406): the env schema resolves an unset
 *  `AUTH_FALLBACK` per mode — `owner` under `single-user`, `deny` under every SSO mode — so this fill now
 *  RESTATES the value the server would reach anyway instead of being what keeps a bare-metal launch from
 *  the boot-fatal `single-user` + flat-`deny` pairing (#1864's cost, 2026-09-18). It is kept because it is
 *  what makes the launch's posture legible: `startPostureLine` below tells the operator, in one sentence,
 *  who can log in, and it can only say that honestly about a value this launcher can see.
 *
 *  IT GOES ON THE CHILD ENV, NEVER IN `.env` (#301): AUTH_FALLBACK is a LAUNCH-ONLY key, and `.env`'s
 *  `override:true` would carry it into every launch from this directory including dev. An explicit value
 *  from either source is left exactly as the operator set it — including `deny`.
 *
 *  THE FILL CARRIES ITS MARKER ({@link AUTH_FALLBACK_FILL_KEY}). The server cannot otherwise tell this fill from a
 *  shell export, and only the export survives the in-app switch to password sign-in, so the switch refuses an
 *  unmarked `owner` before it writes anything. */
export function singleUserFallbackEnv(
  fileEnv: Readonly<Record<string, string | undefined>>,
  ambient: Readonly<Record<string, string | undefined>>,
): Readonly<Record<string, string>> {
  if (effectiveAuthMode(fileEnv, ambient) !== SINGLE_USER_MODE) {
    return {};
  }
  const declared = fileEnv[AUTH_FALLBACK_KEY] ?? ambient[AUTH_FALLBACK_KEY];
  // AUTH_FALLBACK is an ENV NAME (the platform's SCREAMING_SNAKE vocabulary), so it is set by key rather
  // than as an object-literal property — the same idiom NODE_ENV takes in ./spawn-plan.ts.
  return declared === undefined || declared === ""
    ? Object.fromEntries([
        [AUTH_FALLBACK_KEY, OWNER_FALLBACK],
        [AUTH_FALLBACK_FILL_KEY, OWNER_FALLBACK],
      ])
    : {};
}

/** The child env for a launch that overrides `.env` values (`--port <n>`, `--share`) without writing the file.
 *
 *  `.env` loads with override:true, so a value in the file would beat the same key on the child env. The overlay turns
 *  the override off for this launch and restates every `.env` value on the child env, so the file still wins over the
 *  shell for every key except the overridden ones. It also names the restated keys, so the server still reports them
 *  as set in `.env`. */
export function restateFileEnv(
  fileEnv: Readonly<Record<string, string | undefined>>,
  overrides: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> {
  const restated = Object.entries(fileEnv).flatMap(([key, value]) => (value === undefined || key in overrides ? [] : [[key, value] as const]));
  const fromFile = restated.map(([key]) => key).join(",");
  return Object.fromEntries([...restated, ...Object.entries(overrides), [ENV_NO_OVERRIDE_KEY, "1"], [ENV_FROM_FILE_KEY, fromFile]]);
}

// The refusals `--share` answers with itself: the sign-in modes that already sign people in their own way, which a
// relay would break. Single-user is the one refused mode the launcher fixes instead (see `shareOverrides`).
type SsoShareRefusal = Exclude<(typeof SHARE_MODE_REFUSAL)[keyof typeof SHARE_MODE_REFUSAL], "share_single_user" | null>;

function ssoShareRefusal(code: SsoShareRefusal): string {
  switch (code) {
    case "share_oidc":
      return "--share refused: your identity provider sends people back only to the addresses in OIDC_REDIRECT_URIS, and a relay's random name is never one of them, so no one could sign in through it. Friends join at that address with an invite link; run pnpm start without --share.";
    case "share_forward_header":
      return "--share refused: a relay on this machine reaches the app from loopback, and forward-header mode trusts a loopback proxy to name the user, so a visitor could claim any account. Friends reach this server through your auth proxy; run pnpm start without --share.";
    default: {
      const exhaustive: never = code;
      return exhaustive;
    }
  }
}

// Why `--share` cannot serve this box, or null. An oidc or forward-header box is refused; a single-user box is not,
// because `--share` starts that run in the local sign-in mode. Private: `startLaunch` is the only caller, so no launch
// plan exists without this answer.
function shareLaunchRefusal(fileEnv: Readonly<Record<string, string | undefined>>, ambient: Readonly<Record<string, string | undefined>>): string | null {
  const refusal = SHARE_MODE_REFUSAL[currentAuthMode(fileEnv, ambient)];
  return refusal === null || refusal === "share_single_user" ? null : ssoShareRefusal(refusal);
}

/** What `--share` overrides: the relay, and on a just-me box the login mode and a loopback bind. A single-user box
 *  runs this launch in the local sign-in mode, its documented path; any other box keeps its mode and bind (an SSO box
 *  never gets here: {@link shareLaunchRefusal}). `ALLOWED_HOSTS` is never touched: the relay host lives in the server's
 *  relay registry, so a relay restart under a new name cannot be refused. */
function shareOverrides(
  fileEnv: Readonly<Record<string, string | undefined>>,
  ambient: Readonly<Record<string, string | undefined>>,
): readonly (readonly [string, string])[] {
  // A relayed visitor is never the owner, so single-user would answer 401 to every friend: a share signs in.
  const justMe = currentAudience(fileEnv, ambient) === "just-me";
  // A just-me box shared in `local` binds loopback: production `local` otherwise listens on every interface, which would
  // open the LAN over plain http beside the relay.
  const signIn = justMe ? [[AUTH_MODE_KEY, PASSWORD_MODE] as const, [BIND_HOST_KEY, LOOPBACK_BIND_HOST] as const] : [];
  return [[SHARE_RELAY_KEY, SHARE_RELAY_QUICK], ...signIn];
}

/** The `.env` values this invocation's flags override for the launch. */
function launchOverrides(
  invocation: StartInvocation,
  fileEnv: Readonly<Record<string, string | undefined>>,
  ambient: Readonly<Record<string, string | undefined>>,
): Readonly<Record<string, string>> {
  const port = invocation.port === null ? [] : [[PORT_ENV, String(invocation.port)] as const];
  const share = invocation.share ? shareOverrides(fileEnv, ambient) : [];
  return Object.fromEntries([...port, ...share]);
}

/** One launch from the `.env` read for it: the single-user fill, the flags' overrides and the supervisor marker on the
 *  child env, or the refusal of a `--share` this box cannot serve. The supervisor calls this on every spawn, so a
 *  restart after a mode change drops a stale fill and refuses a share the new mode cannot serve. */
export function startLaunch(opts: {
  readonly repoRoot: string;
  readonly nodePath: string;
  readonly fileEnv: Readonly<Record<string, string | undefined>>;
  readonly ambient: Readonly<Record<string, string | undefined>>;
  readonly invocation: StartInvocation;
  readonly logPath: string;
}): StartLaunch {
  const refusal = opts.invocation.share ? shareLaunchRefusal(opts.fileEnv, opts.ambient) : null;
  if (refusal !== null) {
    return { kind: "refused", reason: refusal };
  }
  const overrides = launchOverrides(opts.invocation, opts.fileEnv, opts.ambient);
  // The file as the server will read it: the overrides win over the file, so the mode is decided by both.
  const fileView = { ...opts.fileEnv, ...overrides };
  const fallbackEnv = singleUserFallbackEnv(fileView, opts.ambient);
  const restated = Object.keys(overrides).length === 0 ? {} : restateFileEnv(opts.fileEnv, overrides);
  const plan = startSpawnPlan({
    repoRoot: opts.repoRoot,
    nodePath: opts.nodePath,
    baseEnv: opts.ambient,
    launchEnv: { ...fallbackEnv, ...restated, ...Object.fromEntries([[SUPERVISOR_ENV_KEY, START_SUPERVISOR]]) },
    logPath: opts.logPath,
  });
  return { kind: "launch", plan, mode: effectiveAuthMode(fileView, opts.ambient), fallbackFilled: Object.keys(fallbackEnv).length > 0 };
}

/** The production spawn, from the ONE prod spawn plan (lib/spawn-plan.ts) — identical argv, cwd and
 *  NODE_ENV to what `stack up prod` and the container run, so the no-server-build-step pin covers this
 *  launcher too. The launch env rides in as part of the BASE env rather than as a second
 *  overlay: `buildProdSpawnPlan`'s overlay slot belongs to `--debug`, and there is exactly one env here. */
export function startSpawnPlan(opts: {
  readonly repoRoot: string;
  readonly nodePath: string;
  readonly baseEnv: Readonly<Record<string, string | undefined>>;
  readonly launchEnv: Readonly<Record<string, string>>;
  readonly logPath: string;
}): ProdSpawnPlan {
  return buildProdSpawnPlan({
    repoRoot: opts.repoRoot,
    nodePath: opts.nodePath,
    baseEnv: { ...opts.baseEnv, ...opts.launchEnv },
    logPath: opts.logPath,
  });
}

/** The owner-password reset's spawn: the server package's own entry, run from the repo root so it reads the `.env` and
 *  the data folder the server reads, under the production `NODE_ENV` every launch of the server gets. */
export function ownerPasswordResetPlan(opts: {
  readonly repoRoot: string;
  readonly nodePath: string;
  readonly baseEnv: Readonly<Record<string, string | undefined>>;
}): OwnerPasswordResetPlan {
  const inherited = Object.entries(opts.baseEnv).flatMap(([key, value]) => (value === undefined ? [] : [[key, value] as const]));
  return {
    command: opts.nodePath,
    args: [join(opts.repoRoot, OWNER_PASSWORD_RESET_ENTRY_REL)],
    env: Object.fromEntries([...inherited, ["NODE_ENV" satisfies EnvKey, "production"]]),
    cwd: opts.repoRoot,
  };
}

/** The address the banner prints and the browser opens. */
export function startAppUrl(port: number): string {
  return `http://localhost:${String(port)}`;
}

/** Does this invocation open the app in the default browser once the server answers? Only a start with a person at
 *  the terminal of this machine does: a service manager, a CI job or a pipe has no one to show a tab to, and an SSH
 *  session's person sits at another machine. An unset or empty setting is
 *  `on`; a value that is neither is refused rather than read as either, so a typo cannot open a browser on a box
 *  whose owner meant to turn it off. */
export function startBrowser(opts: {
  readonly interactive: boolean;
  readonly fileEnv: Readonly<Record<string, string | undefined>>;
  readonly ambient: Readonly<Record<string, string | undefined>>;
}): StartBrowser {
  const declared = opts.fileEnv[OPEN_BROWSER_KEY] ?? opts.ambient[OPEN_BROWSER_KEY] ?? "";
  if (declared === OPEN_BROWSER_OFF) {
    return { kind: "skip" };
  }
  if (declared !== "" && declared !== OPEN_BROWSER_ON) {
    return {
      kind: "refused",
      reason: `${OPEN_BROWSER_KEY}=${declared} is neither ${OPEN_BROWSER_ON} nor ${OPEN_BROWSER_OFF}, so no browser was opened. Set ${OPEN_BROWSER_KEY}=${OPEN_BROWSER_OFF} in .env to stop this message.`,
    };
  }
  const overSsh = SSH_SESSION_KEYS.some((key) => (opts.ambient[key] ?? "") !== "");
  return opts.interactive && !overSsh ? { kind: "open" } : { kind: "skip" };
}

/** WHO CAN LOG IN, in one line. `single-user` is the default mode and the one whose reach surprises
 *  people: it has no login, so the server listens on loopback only and another device cannot connect at all
 *  (foundation/env/bind.ts). */
function startPostureLine(mode: string, fallbackFilled: boolean): string {
  if (mode !== SINGLE_USER_MODE) {
    return `mode: ${mode} — sign in as that mode configures.`;
  }
  if (fallbackFilled) {
    return "mode: single-user — you are the owner FROM THIS MACHINE (AUTH_FALLBACK=owner, loopback only); another device on your network cannot connect.";
  }
  return "mode: single-user with your own AUTH_FALLBACK — left exactly as you set it.";
}

/** The ONE banner — the URL, the login posture, and how to let another device in. Deliberately five lines:
 *  a stranger reads a wall of text as noise, and the reach rule (loopback-only) is the one fact that will
 *  otherwise surprise them from their phone. */
export function startBannerLines(opts: {
  readonly port: number;
  readonly mode: string;
  readonly fallbackFilled: boolean;
  readonly share: boolean;
}): readonly string[] {
  const posture = startPostureLine(opts.mode, opts.fallbackFilled);
  return ["", `  orbweaver is running:  ${startAppUrl(opts.port)}`, `  ${posture}`, reachLine(opts), "  Ctrl-C stops the server.", ""];
}

/** How another device gets in: the share link, this machine's address under a login mode, or the setup command
 *  that turns a login on. */
function reachLine(opts: { readonly port: number; readonly mode: string; readonly share: boolean }): string {
  if (opts.share) {
    return "  sharing: the server starts a public link and prints it; anyone with the link reaches the sign-in page.";
  }
  if (opts.mode !== SINGLE_USER_MODE) {
    return `  other devices: open this machine's address on port ${String(opts.port)}; put HTTPS in front, or the login travels in clear.`;
  }
  return `  other devices need a login: run \`${SETUP_COMMAND}\`; put HTTPS in front, or the login travels in clear.`;
}
