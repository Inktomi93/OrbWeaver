// @subject packages/server/src/entry/auth/seam.ts
// @subject packages/server/src/foundation/env/record/index.ts
// The bare-metal recovery for a forgotten local owner password. A production `local` box restarted with the owner
// fallback and `AUTH_BREAK_GLASS` lets a browser on the box in as the owner with no credential, and Users → Reset
// password sets a new owner password through the owner's own tRPC door. The old password and the old session stop
// working; a peer off the box gets neither the owner nor the door; the same fallback without the flag refuses to boot.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AUTH_FALLBACK_KEY, AUTH_MODE_KEY, OWNER_FALLBACK } from "@orb/contracts/identity";
import { expect, test } from "@orb/testkit/node";
import { SignInRefusal, signInWithPassword } from "@orb/testkit/node/auth";
import { createServerHarness } from "@orb/testkit/node/composed";
import { authMe, wireClient, wireViewer } from "../_auth-roots.ts";

const LOOPBACK = "127.0.0.1";
const LAN_PEER = "192.168.1.27";
const FORGOTTEN_PASSWORD = "break-glass-forgotten-password";
const NEW_PASSWORD = "break-glass-recovered-password";
const ANONYMOUS = { authenticated: false, handle: null, role: null };
const RECOVERY_ENV = { ["NODE_ENV"]: "production", [AUTH_MODE_KEY]: "local", [AUTH_FALLBACK_KEY]: OWNER_FALLBACK };
const BREAK_GLASS = { ["AUTH_BREAK_GLASS"]: "true" };

test("break-glass on a production local box lets the on-box owner reset a forgotten password through Users", async () => {
  await using owner = new AsyncDisposableStack();
  const clientDistDir = await mkdtemp(join(tmpdir(), "orb-break-glass-"));
  owner.defer(() => rm(clientDistDir, { recursive: true, force: true }));
  await writeFile(join(clientDistDir, "index.html"), "<!doctype html><title>Break-glass fixture</title>");
  let peer = LOOPBACK;
  // Production `local` listens on every interface by default, which is how a LAN peer reaches it at all.
  const options = { clientDistDir, allowPublicBind: true, physicalPeer: (): string => peer };

  // The owner fallback in a production login mode is refused without the flag.
  await expect(createServerHarness({ ...options, env: RECOVERY_ENV })).rejects.toThrow(/SSO BYPASS/u);

  await using root = await createServerHarness({ ...options, env: { ...RECOVERY_ENV, ...BREAK_GLASS } });
  const seeded = await root.principalFor(root.ownerId);
  await root.services.admin.resetPassword({ principal: seeded, userId: seeded.userId, password: FORGOTTEN_PASSWORD });
  const oldCookie = await signInWithPassword(root, seeded.handle, FORGOTTEN_PASSWORD);
  expect(await authMe(root, { cookie: oldCookie })).toEqual({ authenticated: true, handle: seeded.handle, role: "owner" });

  // A browser on the box carries no credential and is the owner; it finds its own id where the Users list does.
  expect(await authMe(root)).toEqual({ authenticated: true, handle: seeded.handle, role: "owner" });
  const me = await wireViewer(root);
  expect(me).toEqual({ userId: root.ownerId, handle: seeded.handle, globalRole: "owner" });

  // A peer off the box is anonymous, and the reset door refuses it.
  peer = LAN_PEER;
  expect(await authMe(root)).toEqual(ANONYMOUS);
  await expect(wireClient(root).admin.resetPassword.mutate({ userId: me.userId, password: NEW_PASSWORD })).rejects.toMatchObject({
    data: { code: "UNAUTHORIZED" },
  });

  peer = LOOPBACK;
  await expect(wireClient(root).admin.resetPassword.mutate({ userId: me.userId, password: NEW_PASSWORD })).resolves.toEqual({ ok: true });

  peer = LAN_PEER;
  expect(await authMe(root, { cookie: oldCookie })).toEqual(ANONYMOUS);
  await expect(signInWithPassword(root, seeded.handle, FORGOTTEN_PASSWORD)).rejects.toMatchObject({ name: SignInRefusal.name, status: 401 });
  const newCookie = await signInWithPassword(root, seeded.handle, NEW_PASSWORD);
  expect(await authMe(root, { cookie: newCookie })).toEqual({ authenticated: true, handle: seeded.handle, role: "owner" });
});
