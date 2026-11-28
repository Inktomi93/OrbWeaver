// @subject packages/server/src/foundation/env/record/index.ts
// The container's login switch is one line. A root boots over the env the shipped image hands the app: the Dockerfile's
// ENV lines, then `docker/orbweaver.env`, then the operator's `docker/orbweaver.local.env` over it, on the bind
// `docker-compose.yaml` sets and from the Docker gateway every published port delivers. `AUTH_MODE=local` alone signs the
// owner in with a password and trusts no peer; the shipped default still makes the gateway the owner; a half-switched
// pair refuses to boot.
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { AUTH_FALLBACK_KEY, AUTH_FALLBACK_TRUSTED_PEERS_KEY, AUTH_MODE_KEY, signInModeEnvLines } from "@orb/contracts/identity";
import { authConfigFromEnv } from "@orb/server/entry/auth";
import { signInWithPassword } from "@orb/testkit/node/auth";
import { createServerHarness } from "@orb/testkit/node/composed";
import { expect, test } from "@orb/testkit/tooling";
import { authMe } from "../_auth-roots.ts";

// A compose network's gateway, the address Docker's port publication hands the app for every client.
const DOCKER_GATEWAY_PEER = "172.18.0.1";
// The container's own listen interface (`docker-compose.yaml`, `BIND_HOST`).
const CONTAINER_BIND_HOST = "0.0.0.0";
const OWNER_PASSWORD = "docker-login-switch-password";
// The keys the image's env layers set that this posture reads; the other shipped keys have their own harness options.
const POSTURE_KEYS = [AUTH_MODE_KEY, AUTH_FALLBACK_KEY, AUTH_FALLBACK_TRUSTED_PEERS_KEY, "NODE_ENV", "ORB_CONTAINER"] as const;
type PostureEnv = Partial<Record<(typeof POSTURE_KEYS)[number], string>>;
const ANONYMOUS = { authenticated: false, handle: null, role: null };

/** The posture the container's env layers resolve to, with `local` as the operator's own file. */
async function containerPosture(repoRoot: string, local: Readonly<Record<string, string>>): Promise<PostureEnv> {
  const image = Object.fromEntries(
    [...(await readFile(join(repoRoot, "Dockerfile"), "utf8")).matchAll(/^ENV (\w+)=(\S+)$/gmu)].map(([, key = "", value = ""]) => [key, value]),
  );
  const layered = { ...image, ...parseEnv(await readFile(join(repoRoot, "docker/orbweaver.env"), "utf8")), ...local };
  return Object.fromEntries(POSTURE_KEYS.flatMap((key) => (layered[key] === undefined ? [] : [[key, layered[key]]])));
}

/** A production root over `env`, serving a one-page client bundle `owner` removes after the root closes. */
async function containerRoot(owner: AsyncDisposableStack, env: PostureEnv): ReturnType<typeof createServerHarness> {
  const clientDistDir = await mkdtemp(join(tmpdir(), "orb-docker-login-"));
  owner.defer(() => rm(clientDistDir, { recursive: true, force: true }));
  await writeFile(join(clientDistDir, "index.html"), "<!doctype html><title>Docker login fixture</title>");
  return await createServerHarness({
    env,
    clientDistDir,
    bindHost: CONTAINER_BIND_HOST,
    allowPublicBind: true,
    containerMarker: true,
    physicalPeer: () => DOCKER_GATEWAY_PEER,
  });
}

test("AUTH_MODE=local alone signs the owner in with a password and admits no peer without one", async ({ repoRoot }) => {
  await using owner = new AsyncDisposableStack();
  // The lines the Multi-user helper prints for this switch are the one line.
  const lines = signInModeEnvLines("local");
  expect(lines).toEqual([[AUTH_MODE_KEY, "local"]]);
  await using root = await containerRoot(owner, await containerPosture(repoRoot, Object.fromEntries(lines)));
  const config = authConfigFromEnv(root.env);
  expect({ mode: config.mode, fallback: config.fallback, fallbackTrustedPeers: config.fallbackTrustedPeers }).toEqual({
    mode: "local",
    fallback: "deny",
    fallbackTrustedPeers: [],
  });
  expect(await authMe(root)).toEqual(ANONYMOUS);

  // Positive control: the same gateway peer signs in with the owner's password.
  const principal = await root.principalFor(root.ownerId);
  await root.services.admin.resetPassword({ principal, userId: principal.userId, password: OWNER_PASSWORD });
  const cookie = await signInWithPassword(root, principal.handle, OWNER_PASSWORD);
  expect(await authMe(root, { cookie })).toEqual({ authenticated: true, handle: principal.handle, role: "owner" });
});

test("the shipped default makes the Docker gateway the owner with no login", async ({ repoRoot }) => {
  await using owner = new AsyncDisposableStack();
  await using root = await containerRoot(owner, await containerPosture(repoRoot, {}));
  expect(authConfigFromEnv(root.env)).toMatchObject({ mode: "single-user", fallback: "owner" });
  expect(await authMe(root)).toMatchObject({ authenticated: true, role: "owner" });
});

test.for([
  { half: "a login mode that keeps the owner fallback", local: { [AUTH_MODE_KEY]: "local", [AUTH_FALLBACK_KEY]: "owner" }, refusal: /SSO BYPASS/u },
  { half: "a deny fallback without a login mode", local: { [AUTH_FALLBACK_KEY]: "deny" }, refusal: /leaves NO way to authenticate/u },
])("$half refuses to boot", async ({ local, refusal }, { repoRoot }) => {
  await using owner = new AsyncDisposableStack();
  const env = await containerPosture(repoRoot, local);
  await expect(containerRoot(owner, env)).rejects.toThrow(refusal);
});
