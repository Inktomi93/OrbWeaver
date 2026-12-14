// @subject packages/server/src/domain/share/verbs/enable-sign-in.ts
// @subject packages/server/src/infra/storage/env-file.ts
// The owner's Start sharing on a just-me install turns password sign-in on for good (D255): through the owner's tRPC
// door it stores the owner password, turns on the seating a share needs, rewrites `.env` and asks the supervisor for a
// restart, and the restarted server signs the owner in with that password. Every refusal and every failed step leaves
// the install single-user: the same `.env` bytes, the same seating, no restart.
import { existsSync, readFileSync, statSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { platform, tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { authConfigSchema } from "@orb/contracts/auth-config";
import {
  AUTH_FALLBACK_KEY,
  AUTH_MODE_KEY,
  BARE_METAL_ENV_FILE,
  BIND_HOST_KEY,
  LOOPBACK_BIND_HOST,
  MIN_PASSWORD_LENGTH,
  OWNER_FALLBACK,
} from "@orb/contracts/identity";
import { settings } from "@orb/db";
import { DomainOperationError } from "@orb/kit/errors";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { expect, test } from "@orb/testkit/node";
import { signInWithPassword } from "@orb/testkit/node/auth";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, refuseWrites } from "@orb/testkit/node/composed";
import { SIGN_IN_SWITCH_CODES } from "#server/domain/share/substrate/index.ts";
import type { ServerRestartPort } from "#server/ports/admin.needs.ts";

const OWNER_PASSWORD = "enable-sign-in-password";
const LOOPBACK_PEER = "127.0.0.1";
const SWITCH_ROUTE = "/api/trpc/share.enableSignIn";
const AUTH_CONFIG_ROUTE = "/api/auth/config";
// An operator's `.env` from a just-me box: a comment and a port, each a line the switch must keep, and no bind pin, the
// single-user default that binds loopback without one.
const JUST_ME_ENV = "# my notes\nPORT=8788\n";
const SWITCHED_ENV = `${JUST_ME_ENV}${AUTH_MODE_KEY}=local\n${BIND_HOST_KEY}=${LOOPBACK_BIND_HOST}\n`;
const SEATING_OFF = { localMultiUser: false, discreetLogin: false };
const SEATING_ON = { localMultiUser: true, discreetLogin: true };
// The owner, group and other permission bits; Windows reports none of the group or other bits.
const PERMISSION_SPACE = 0o1000;
const OWNER_ONLY = 0o600;
const POSIX_MODES = platform() !== "win32";

/** A supervised restart port that records the `.env` text it saw when the switch asked for the restart. */
function recordingRestart(envFile: string): { readonly port: ServerRestartPort; readonly seen: (string | null)[] } {
  const seen: (string | null)[] = [];
  return { seen, port: { supervised: true, restart: () => seen.push(existsSync(envFile) ? readFileSync(envFile, "utf8") : null) } };
}

/** A directory the test owns, holding the root's `.env`. */
async function envDir(owner: AsyncDisposableStack): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "orb-enable-sign-in-"));
  owner.defer(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function seating(root: ServerTestHarness): { readonly localMultiUser: boolean; readonly discreetLogin: boolean } {
  const { localMultiUser, discreetLogin } = root.services.settings.getEffectiveConfig();
  return { localMultiUser, discreetLogin };
}

async function ownerSignsIn(root: ServerTestHarness, password: string): Promise<boolean> {
  const owner = await root.principalFor(root.ownerId);
  return (await root.app.sessions.authenticate(owner.handle, password)) === root.ownerId;
}

interface SwitchRoot {
  readonly root: ServerTestHarness;
  readonly envFile: string;
  readonly restarts: (string | null)[];
}

/** A single-user bare-metal root under a recording supervisor, over a `.env` holding {@link JUST_ME_ENV}. */
async function justMeRoot(
  owner: AsyncDisposableStack,
  options: Omit<Parameters<typeof createServerHarness>[0] & object, "envFilePath" | "serverRestart"> & { readonly supervised?: boolean } = {},
): Promise<SwitchRoot> {
  const { supervised = true, ...rest } = options;
  const envFile = join(await envDir(owner), BARE_METAL_ENV_FILE);
  await writeFile(envFile, JUST_ME_ENV);
  const restart = recordingRestart(envFile);
  const root = owner.use(
    await createServerHarness({ physicalPeer: () => LOOPBACK_PEER, ...rest, envFilePath: envFile, ...(supervised ? { serverRestart: restart.port } : {}) }),
  );
  return { root, envFile, restarts: restart.seen };
}

/** The install is just-me exactly as before: the same `.env`, the seating off and no restart asked for. */
function expectJustMe({ root, envFile, restarts }: SwitchRoot): void {
  expect(readFileSync(envFile, "utf8")).toBe(JUST_ME_ENV);
  expect(seating(root)).toEqual(SEATING_OFF);
  expect(restarts).toEqual([]);
}

test("the owner's switch writes local and a loopback pin into .env, seats friends and restarts, and the restarted server binds loopback and signs the owner in", async () => {
  await using owner = new AsyncDisposableStack();
  const just = await justMeRoot(owner);
  const { root, envFile, restarts } = just;
  expectJustMe(just);
  expect(await ownerSignsIn(root, OWNER_PASSWORD)).toBe(false);

  const ownerCaller = await root.internalCallerFor(root.ownerId);
  await expect(ownerCaller.share.enableSignIn({ password: OWNER_PASSWORD })).resolves.toEqual({ restarting: true });
  // One restart, asked for once `.env` held the new mode and the loopback pin, with every other line kept.
  expect(restarts).toEqual([SWITCHED_ENV]);
  expect(seating(root)).toEqual(SEATING_ON);
  expect(await ownerSignsIn(root, OWNER_PASSWORD)).toBe(true);
  // The running process keeps its boot mode until the supervisor replaces it.
  expect((await ownerCaller.share.signInMode()).mode).toBe("single-user");

  // The supervisor's next spawn: the same database in production under the env the file now holds. Production `local`
  // with no pin listens on every interface, which this root refuses to do, so the bind below is the pin's doing.
  const fileEnv = parseEnv(readFileSync(envFile, "utf8"));
  const clientDistDir = await envDir(owner);
  await writeFile(join(clientDistDir, "index.html"), "<!doctype html><title>restarted</title>");
  const bindHost = fileEnv[BIND_HOST_KEY];
  await using restarted = await createServerHarness({
    db: root.db,
    ownerId: root.ownerId,
    clock: root.clock,
    ids: root.ids,
    physicalPeer: () => LOOPBACK_PEER,
    clientDistDir,
    env: { [AUTH_MODE_KEY]: fileEnv[AUTH_MODE_KEY] ?? "", ["NODE_ENV"]: "production" },
    ...(bindHost === undefined ? {} : { bindHost }),
  });
  expect((await restarted.listen()).address).toBe(LOOPBACK_BIND_HOST);
  const config = authConfigSchema.parse(await (await restarted.http.request(AUTH_CONFIG_ROUTE)).json());
  expect({ mode: config.mode, discreetLogin: config.discreetLogin, localFirstRun: config.localFirstRun, multiHumanCapable: config.multiHumanCapable }).toEqual({
    mode: "local",
    discreetLogin: true,
    localFirstRun: false,
    multiHumanCapable: true,
  });
  const ownerPrincipal = await restarted.principalFor(restarted.ownerId);
  await expect(signInWithPassword(restarted, ownerPrincipal.handle, OWNER_PASSWORD)).resolves.toEqual(expect.any(String));
});

test("a switch on an install with no .env creates one that holds only the new mode and the loopback pin", async () => {
  await using owner = new AsyncDisposableStack();
  const envFile = join(await envDir(owner), BARE_METAL_ENV_FILE);
  const restart = recordingRestart(envFile);
  await using root = await createServerHarness({ envFilePath: envFile, serverRestart: restart.port });
  await (await root.internalCallerFor(root.ownerId)).share.enableSignIn({ password: OWNER_PASSWORD });
  const [written] = restart.seen;
  expect(parseEnv(written ?? "")).toEqual({ [AUTH_MODE_KEY]: "local", [BIND_HOST_KEY]: LOOPBACK_BIND_HOST });
});

test.skipIf(!POSIX_MODES)("a created .env is readable by its owner alone, and a rewritten one keeps its permission bits", async () => {
  await using owner = new AsyncDisposableStack();
  const created = join(await envDir(owner), BARE_METAL_ENV_FILE);
  await using fresh = await createServerHarness({ envFilePath: created, serverRestart: recordingRestart(created).port });
  await (await fresh.internalCallerFor(fresh.ownerId)).share.enableSignIn({ password: OWNER_PASSWORD });
  expect(statSync(created).mode % PERMISSION_SPACE).toBe(OWNER_ONLY);

  const sharedMode = 0o640;
  const kept = join(await envDir(owner), BARE_METAL_ENV_FILE);
  await writeFile(kept, JUST_ME_ENV, { mode: sharedMode });
  await using rewritten = await createServerHarness({ envFilePath: kept, serverRestart: recordingRestart(kept).port });
  await (await rewritten.internalCallerFor(rewritten.ownerId)).share.enableSignIn({ password: OWNER_PASSWORD });
  expect(statSync(kept).mode % PERMISSION_SPACE).toBe(sharedMode);
});

test("a too-short password is refused before anything is written", async () => {
  await using owner = new AsyncDisposableStack();
  const just = await justMeRoot(owner);
  const ownerCaller = await just.root.internalCallerFor(just.root.ownerId);
  // The owner-password verb's coded refusal (admin owns the code); the full-length control below shows length is the reason.
  await expect(ownerCaller.share.enableSignIn({ password: OWNER_PASSWORD.slice(0, MIN_PASSWORD_LENGTH - 1) })).rejects.toMatchObject({
    code: "BAD_REQUEST",
    cause: expect.any(DomainOperationError),
  });
  expectJustMe(just);
  // Positive control: the same password at full length on the same root switches.
  await ownerCaller.share.enableSignIn({ password: OWNER_PASSWORD });
  expect(just.restarts).toEqual([SWITCHED_ENV]);
});

test("a delegated admin is refused and nothing changes; the owner on the same root switches", async () => {
  await using owner = new AsyncDisposableStack();
  const just = await justMeRoot(owner);
  const delegate = await just.root.actor({ role: "admin" });
  const adminCaller = await just.root.internalCallerFor(delegate.id);
  await expect(adminCaller.share.enableSignIn({ password: OWNER_PASSWORD })).rejects.toMatchObject({ code: "FORBIDDEN" });
  expectJustMe(just);
  expect(await ownerSignsIn(just.root, OWNER_PASSWORD)).toBe(false);

  await (await just.root.internalCallerFor(just.root.ownerId)).share.enableSignIn({ password: OWNER_PASSWORD });
  expect(just.restarts).toEqual([SWITCHED_ENV]);
});

// Each root differs from the first case's only by the named posture, which is that case's positive control.
test.for([
  { posture: "a container", options: { containerMarker: true }, code: SIGN_IN_SWITCH_CODES.container },
  { posture: "an unsupervised server", options: { supervised: false }, code: SIGN_IN_SWITCH_CODES.unsupervised },
  { posture: "a server already in a login mode", options: { env: { [AUTH_MODE_KEY]: "local" } }, code: SIGN_IN_SWITCH_CODES.notSingleUser },
  // The restarted local server would refuse to boot beside the shell's owner fallback while the owner's browser waits.
  {
    posture: "a shell that exports the owner fallback",
    options: { env: { [AUTH_FALLBACK_KEY]: OWNER_FALLBACK } },
    code: SIGN_IN_SWITCH_CODES.ownerFallbackExported,
  },
] as const)("$posture refuses the switch and keeps its password, .env and seating", async ({ options, code }) => {
  await using owner = new AsyncDisposableStack();
  const just = await justMeRoot(owner, options);
  const ownerCaller = await just.root.internalCallerFor(just.root.ownerId);
  await expect(ownerCaller.share.enableSignIn({ password: OWNER_PASSWORD })).rejects.toMatchObject({ code: "BAD_REQUEST", cause: { code } });
  expectJustMe(just);
  expect(await ownerSignsIn(just.root, OWNER_PASSWORD)).toBe(false);
});

test("a refused seating write leaves .env alone and asks for no restart", async () => {
  await using owner = new AsyncDisposableStack();
  const just = await justMeRoot(owner);
  const ownerCaller = await just.root.internalCallerFor(just.root.ownerId);
  await ownerCaller.settings.getAppSettingsWithOverrides();
  await using refusal = await refuseWrites(just.root.db, { table: settings, event: "INSERT", message: "seating refused" });
  try {
    await expect(ownerCaller.share.enableSignIn({ password: OWNER_PASSWORD })).rejects.toMatchObject({
      cause: { cause: expect.objectContaining({ message: expect.stringContaining("seating refused") }) },
    });
  } finally {
    await refusal.lift();
  }
  expectJustMe(just);
  // Positive control: with the settings writable again, the same switch goes through.
  await ownerCaller.share.enableSignIn({ password: OWNER_PASSWORD });
  expect(just.restarts).toEqual([SWITCHED_ENV]);
});

test("a .env that cannot be replaced puts the seating back and asks for no restart; once it can, the switch goes through", async () => {
  await using owner = new AsyncDisposableStack();
  const dir = await envDir(owner);
  // A directory where the file should be, so the edit fails before it replaces anything.
  const envFile = join(dir, BARE_METAL_ENV_FILE);
  await mkdir(envFile);
  const restart = recordingRestart(envFile);
  await using root = await createServerHarness({ envFilePath: envFile, serverRestart: restart.port });
  const ownerCaller = await root.internalCallerFor(root.ownerId);

  await expect(ownerCaller.share.enableSignIn({ password: OWNER_PASSWORD })).rejects.toMatchObject({
    code: "BAD_REQUEST",
    cause: { code: SIGN_IN_SWITCH_CODES.envWriteFailed },
  });
  expect(seating(root)).toEqual(SEATING_OFF);
  expect(restart.seen).toEqual([]);

  await rm(envFile, { recursive: true });
  await ownerCaller.share.enableSignIn({ password: OWNER_PASSWORD });
  expect(restart.seen).toHaveLength(1);
  expect(seating(root)).toEqual(SEATING_ON);
});

test("a second switch while one is under way is refused, and only one restart is asked for", async () => {
  await using owner = new AsyncDisposableStack();
  const just = await justMeRoot(owner);
  const ownerCaller = await just.root.internalCallerFor(just.root.ownerId);
  const outcomes = await Promise.allSettled([
    ownerCaller.share.enableSignIn({ password: OWNER_PASSWORD }),
    ownerCaller.share.enableSignIn({ password: OWNER_PASSWORD }),
  ]);
  expect(outcomes.map(({ status }) => status).toSorted()).toEqual(["fulfilled", "rejected"]);
  expect(outcomes.find(({ status }) => status === "rejected")).toMatchObject({ reason: { code: "CONFLICT" } });
  expect(just.restarts).toEqual([SWITCHED_ENV]);
});

// A page on another site can send these bodies with no preflight, and the owner fallback admits a loopback request with
// no cookie, so the content-type guard, the Host allowlist and the relay tell are the whole defence on this path.
const FORGED_BODIES = [
  { kind: "text/plain", init: { body: JSON.stringify({ password: OWNER_PASSWORD }) } },
  { kind: "form-urlencoded", init: { body: new URLSearchParams({ password: OWNER_PASSWORD }) } },
  { kind: "multipart", init: { body: formOf({ password: OWNER_PASSWORD }) } },
  { kind: "octet-stream", init: { headers: { "content-type": "application/octet-stream" }, body: JSON.stringify({ password: OWNER_PASSWORD }) } },
] as const;
const JSON_BODY = { "content-type": "application/json" };

function formOf(fields: Readonly<Record<string, string>>): FormData {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    form.append(name, value);
  }
  return form;
}

async function statusOf(root: ServerTestHarness, init: RequestInit): Promise<number> {
  const response = await root.http.request(SWITCH_ROUTE, { method: "POST", ...init });
  await response.arrayBuffer();
  return response.status;
}

test("a cross-site post on the loopback owner fallback is refused by content type, Host and relay tell, and header-less JSON from loopback switches", async () => {
  await using owner = new AsyncDisposableStack();
  const just = await justMeRoot(owner);
  const body = JSON.stringify({ password: OWNER_PASSWORD });
  const refused = [
    ...FORGED_BODIES.map(({ kind, init }) => ({ kind, init: init satisfies RequestInit, status: HTTP_STATUS.unsupportedMediaType })),
    { kind: "foreign Host", init: { headers: { ...JSON_BODY, host: "attacker.example" }, body }, status: HTTP_STATUS.misdirectedRequest },
    { kind: "x-forwarded-for", init: { headers: { ...JSON_BODY, "x-forwarded-for": "203.0.113.9" }, body }, status: HTTP_STATUS.unauthorized },
    { kind: "forwarded", init: { headers: { ...JSON_BODY, forwarded: "for=203.0.113.9" }, body }, status: HTTP_STATUS.unauthorized },
  ];
  for (const { kind, init, status } of refused) {
    expect(await statusOf(just.root, init), kind).toBe(status);
  }
  expectJustMe(just);
  expect(await ownerSignsIn(just.root, OWNER_PASSWORD)).toBe(false);

  // Control: the same body as JSON, with no CSRF header and no cookie, reaches the verb through the owner fallback.
  expect(await statusOf(just.root, { headers: JSON_BODY, body })).toBe(HTTP_STATUS.ok);
  expect(just.restarts).toEqual([SWITCHED_ENV]);
});
