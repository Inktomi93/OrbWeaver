// Each axis refuses the first attempt past its cap through the real mount, while every earlier axis still passes, so
// the refusal belongs to the axis under test. A case spending a whole bucket lowers that bucket's floor in its record.
// @subject packages/server/src/entry/rate-limit-gate.ts
// @subject packages/server/src/entry/http/auth-routes.ts
import { AUTH_FALLBACK_KEY, AUTH_MODE_KEY, CSRF_HEADER } from "@orb/contracts/identity";
import { HTTP_STATUS } from "@orb/kit/http-status";
import type { Handle } from "@orb/kit/ids";
import { castId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerHarnessOptions, ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import { signedInMember } from "./_auth-roots.ts";

// No case reads a seeded library, and each sign-in would seed one.
const LOCAL = { [AUTH_MODE_KEY]: "local", [AUTH_FALLBACK_KEY]: "deny", ["SEED_CONTENT"]: "off" } as const;
const CSRF = { [CSRF_HEADER]: "1" } as const;
const PEER = "203.0.113.9";
// The handle axis sits above the per-IP axis; this bound only stops a broken axis from looping forever.
const HANDLE_AXIS_SEARCH_MULTIPLE = 4;
// A refusal past the cap reads the same at any floor; a low one spends a handful of hashed logins or requests, not hundreds.
const LOWERED_FLOOR = "3";

function localRoot(options: Pick<ServerHarnessOptions, "physicalPeer" | "env"> = {}): Promise<ServerTestHarness> {
  return createServerHarness({ physicalPeer: () => PEER, ...options, env: { ...LOCAL, ...options.env } });
}

async function statusOf(root: ServerTestHarness, path: string, init?: RequestInit): Promise<number> {
  const response = await root.http.request(path, init);
  await response.arrayBuffer();
  return response.status;
}

function login(root: ServerTestHarness, handle: string): Promise<number> {
  return statusOf(root, "/api/auth/login", {
    method: "POST",
    headers: { [CSRF_HEADER]: "1" },
    body: new URLSearchParams({ handle, password: "not-the-password" }),
  });
}

/** Spend `count` attempts in order, one at a time, so a fixed-window count is exact. */
async function spend(count: number, attempt: (index: number) => Promise<number>): Promise<number[]> {
  const statuses: number[] = [];
  for (let index = 0; index < count; index += 1) {
    statuses.push(await attempt(index));
  }
  return statuses;
}

function admittedThenRefused(cap: number, admitted: number): number[] {
  return [...Array.from({ length: cap }, () => admitted), HTTP_STATUS.tooManyRequests];
}

test("the login route refuses the attempt past the per-IP cap, and only a raised floor admits it", async () => {
  await using lowered = await localRoot({ env: { ["RATE_LIMIT_LOGIN"]: LOWERED_FLOOR } });
  const cap = lowered.services.settings.getEffectiveConfig().rateLimits.login;
  expect(await spend(cap + 1, (index) => login(lowered, `ip-axis-${String(index)}`))).toEqual(admittedThenRefused(cap, HTTP_STATUS.unauthorized));

  await using raised = await localRoot({ env: { ["RATE_LIMIT_LOGIN"]: String(cap + 1) } });
  expect(await spend(cap + 1, (index) => login(raised, `ip-axis-${String(index)}`))).toEqual(Array.from({ length: cap + 1 }, () => HTTP_STATUS.unauthorized));
});

test("the handle axis refuses one account past the per-IP cap when rotating peers never trip it", async () => {
  let peer = PEER;
  await using root = await localRoot({ physicalPeer: () => peer, env: { ["RATE_LIMIT_LOGIN"]: LOWERED_FLOOR } });
  const cap = root.services.settings.getEffectiveConfig().rateLimits.login;
  const bound = cap * HANDLE_AXIS_SEARCH_MULTIPLE;
  let admitted = 0;
  let status: number = HTTP_STATUS.unauthorized;
  while (admitted < bound && status === HTTP_STATUS.unauthorized) {
    peer = `198.51.100.${String(admitted + 1)}`;
    status = await login(root, "one-targeted-account");
    admitted += status === HTTP_STATUS.unauthorized ? 1 : 0;
  }
  expect(status).toBe(HTTP_STATUS.tooManyRequests);
  expect(admitted).toBeGreaterThan(cap);
});

test("an anonymous caller is refused past the per-IP tRPC cap and told when to retry", async () => {
  await using root = await localRoot();
  const cap = root.services.settings.getEffectiveConfig().rateLimits.publicIp;
  expect(await spend(cap, () => statusOf(root, "/api/trpc/health", { headers: CSRF }))).toEqual(Array.from({ length: cap }, () => HTTP_STATUS.ok));
  const refused = await root.http.request("/api/trpc/health", { headers: CSRF });
  await refused.arrayBuffer();
  expect(refused.status).toBe(HTTP_STATUS.tooManyRequests);
  expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
});

test("a signed-in member is refused past the per-user request cap", async () => {
  await using root = await localRoot({ env: { ["RATE_LIMIT_AUTHED"]: LOWERED_FLOOR } });
  const { cookie } = await signedInMember(root, castId<Handle>("general-bucket-member"));
  const cap = root.services.settings.getEffectiveConfig().rateLimits.authed;
  expect(await spend(cap + 1, () => statusOf(root, "/api/trpc/sessions.me", { headers: { cookie, ...CSRF } }))).toEqual(
    admittedThenRefused(cap, HTTP_STATUS.ok),
  );
});

test("an AI turn verb is refused past its stricter cap while the general bucket still has room", async () => {
  await using root = await localRoot({ env: { ["RATE_LIMIT_AI_TURN"]: LOWERED_FLOOR } });
  const { cookie } = await signedInMember(root, castId<Handle>("ai-turn-member"));
  const { aiTurn: cap, authed } = root.services.settings.getEffectiveConfig().rateLimits;
  expect(cap).toBeLessThan(authed);
  const turn = (): Promise<number> =>
    statusOf(root, "/api/trpc/chat.send", { method: "POST", headers: { cookie, [CSRF_HEADER]: "1", ["content-type"]: "application/json" }, body: "{}" });
  const statuses = await spend(cap + 1, turn);
  expect(statuses.slice(0, cap)).not.toContain(HTTP_STATUS.tooManyRequests);
  expect(statuses.at(cap)).toBe(HTTP_STATUS.tooManyRequests);
  expect(await statusOf(root, "/api/trpc/sessions.me", { headers: { cookie, ...CSRF } })).toBe(HTTP_STATUS.ok);
});
