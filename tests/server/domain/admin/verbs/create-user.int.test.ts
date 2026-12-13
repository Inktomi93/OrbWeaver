// @subject packages/server/src/domain/admin/verbs/create-user.ts
// @subject packages/server/src/transport/trpc/role-output.ts

import type { UserRole } from "@orb/contracts/identity";
import { USER_ROLES } from "@orb/contracts/identity";
import { DomainForbiddenError, DomainOperationError } from "@orb/kit/errors";
import type { Handle, UserId } from "@orb/kit/ids";
import { castId } from "@orb/kit/ids";
import { nonEmpty } from "@orb/testkit/iso";
import { expect } from "@orb/testkit/node";
import { ADMIN_OP_CODES } from "#server/domain/admin/contract/errors.ts";
import { delegate, NEW_HANDLE, PASSWORD, test } from "./create-user.fixtures.ts";

test("the minted account carries its local-light vector floor", async ({ root }) => {
  const admin = await delegate(root);
  const view = await admin.caller.admin.createUser({ handle: NEW_HANDLE, password: PASSWORD });
  expect(await root.services.connection.list({ principal: await root.principalFor(view.id) })).toHaveLength(2);
});

test("an empty handle is rejected (invalid_handle)", async ({ root }) => {
  const admin = await delegate(root);
  await expect(root.services.admin.createUser({ principal: admin.principal, handle: castId<Handle>("   "), password: PASSWORD })).rejects.toMatchObject({
    code: ADMIN_OP_CODES.invalidHandle,
  });
});

test("a short password is rejected (weak_password)", async ({ root }) => {
  const admin = await delegate(root);
  await expect(root.services.admin.createUser({ principal: admin.principal, handle: NEW_HANDLE, password: "short" })).rejects.toMatchObject({
    code: ADMIN_OP_CODES.weakPassword,
  });
});

test("even the owner cannot mint a second owner (cannot_grant_owner)", async ({ root }) => {
  await expect(
    root.services.admin.createUser({ principal: await root.principalFor(root.ownerId), handle: NEW_HANDLE, password: PASSWORD, role: "owner" }),
  ).rejects.toMatchObject({ code: ADMIN_OP_CODES.cannotGrantOwner });
});

test("a delegated admin cannot mint an admin and writes no account", async ({ root }) => {
  const admin = await delegate(root);
  await expect(root.services.admin.createUser({ principal: admin.principal, handle: NEW_HANDLE, password: PASSWORD, role: "admin" })).rejects.toThrow(
    DomainForbiddenError,
  );
  expect(
    nonEmpty(await root.services.admin.listUsers({ principal: await root.principalFor(root.ownerId) })).filter(({ handle }) => handle === NEW_HANDLE),
  ).toEqual([]);
});

test("a delegated admin cannot mint an owner — authority refuses before owner validation", async ({ root }) => {
  const admin = await delegate(root);
  await expect(root.services.admin.createUser({ principal: admin.principal, handle: NEW_HANDLE, password: PASSWORD, role: "owner" })).rejects.toThrow(
    DomainForbiddenError,
  );
});

test("a duplicate handle is rejected (user_exists)", async ({ root }) => {
  const admin = await delegate(root);
  await admin.caller.admin.createUser({ handle: NEW_HANDLE, password: PASSWORD });
  await expect(root.services.admin.createUser({ principal: admin.principal, handle: NEW_HANDLE, password: PASSWORD })).rejects.toMatchObject({
    code: ADMIN_OP_CODES.userExists,
  });
});

test("a held handle's look-alike is rejected, while a genuinely different handle is minted", async ({ root }) => {
  const admin = await delegate(root);
  await admin.caller.admin.createUser({ handle: castId<Handle>("host"), password: PASSWORD });
  await expect(root.services.admin.createUser({ principal: admin.principal, handle: castId<Handle>("h0st"), password: PASSWORD })).rejects.toMatchObject({
    code: ADMIN_OP_CODES.userExists,
  });
  expect(await admin.caller.admin.createUser({ handle: castId<Handle>("hosts"), password: PASSWORD })).toMatchObject({ handle: "hosts" });
});

test("a mixed-script handle is rejected; a single-script non-Latin handle is minted", async ({ root }) => {
  const admin = await delegate(root);
  await expect(root.services.admin.createUser({ principal: admin.principal, handle: castId<Handle>("hσst"), password: PASSWORD })).rejects.toMatchObject({
    code: ADMIN_OP_CODES.invalidHandle,
  });
  expect(await admin.caller.admin.createUser({ handle: castId<Handle>("Дмитрий"), password: PASSWORD })).toMatchObject({ handle: "Дмитрий" });
});

test("handles containing only zero-width or blank characters are rejected", async ({ root }) => {
  const admin = await delegate(root);
  for (const handle of ["\u200b\u200b", "\u2060", "\u3000"]) {
    await expect(root.services.admin.createUser({ principal: admin.principal, handle: castId<Handle>(handle), password: PASSWORD })).rejects.toMatchObject({
      code: ADMIN_OP_CODES.invalidHandle,
    });
  }
});

test("a handle that only contains the seed key is minted", async ({ root }) => {
  const admin = await delegate(root);
  expect(await admin.caller.admin.createUser({ handle: castId<Handle>("owners"), password: PASSWORD })).toMatchObject({ handle: "owners" });
});

// Who may mint each role, total over both axes by type: the mint gate's decision table.
const MINTERS = ["owner", "delegated admin", "plain user"] as const;
type Minter = (typeof MINTERS)[number];
const MINT_OUTCOMES = ["minted", "forbidden", "cannot grant owner"] as const;
type MintOutcome = (typeof MINT_OUTCOMES)[number];
const MINT_TABLE = {
  owner: { owner: "cannot grant owner", admin: "minted", user: "minted" },
  "delegated admin": { owner: "forbidden", admin: "forbidden", user: "minted" },
  "plain user": { owner: "forbidden", admin: "forbidden", user: "forbidden" },
} as const satisfies Record<Minter, Record<UserRole, MintOutcome>>;

test.for(MINTERS.flatMap((minter) => USER_ROLES.map((role) => [minter, role, MINT_TABLE[minter][role]] as const)))(
  "%s minting a %s account: %s",
  async ([minter, role, outcome], { root }) => {
    const byMinter: Record<Minter, () => Promise<UserId>> = {
      owner: async () => root.ownerId,
      "delegated admin": async () => (await root.actor({ role: "admin" })).id,
      "plain user": async () => (await root.actor()).id,
    };
    const principal = await root.principalFor(await byMinter[minter]());
    const observed = await root.services.admin.createUser({ principal, handle: NEW_HANDLE, password: PASSWORD, role }).then(
      (): MintOutcome => "minted",
      (error: unknown): MintOutcome => {
        if (error instanceof DomainForbiddenError) {
          return "forbidden";
        }
        if (error instanceof DomainOperationError && error.code === ADMIN_OP_CODES.cannotGrantOwner) {
          return "cannot grant owner";
        }
        throw error;
      },
    );
    expect(observed).toBe(outcome);
    const handles = (await root.services.admin.listUsers({ principal: await root.principalFor(root.ownerId) })).map(({ handle }) => handle);
    expect(handles.includes(NEW_HANDLE)).toBe(outcome === "minted");
  },
);

test("a plain user is denied", async ({ root }) => {
  const user = await root.actor();
  await expect(root.services.admin.createUser({ principal: await root.principalFor(user.id), handle: NEW_HANDLE, password: PASSWORD })).rejects.toThrow(
    DomainForbiddenError,
  );
});
