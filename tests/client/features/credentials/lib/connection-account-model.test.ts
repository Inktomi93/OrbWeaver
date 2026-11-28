// The sign-in verdict reads the backend and key source the check reached, so a reply from the wrong route is not "signed in".
import { ANTHROPIC_API_KEY_ENV } from "@orb/contracts/preset";
import type { VerifyAuthResult } from "@orb/contracts/providers";
import { FIRST_PARTY_API_PROVIDER } from "@orb/contracts/providers";
import { expect, test } from "@orb/testkit/node";
import { signInVerdict } from "#client/features/credentials/lib/connection-account-model.ts";

const HEALTHY: VerifyAuthResult = {
  ok: true,
  apiKeySource: "none",
  reply: "ok",
  costUsd: 0,
  account: { email: "owner@example.test", subscriptionType: "max", apiProvider: FIRST_PARTY_API_PROVIDER },
};

test("a first-party subscription sign-in reads healthy with its account", () => {
  expect(signInVerdict(HEALTHY)).toEqual({ ok: true, title: "Signed in to the Claude subscription.", detail: "owner@example.test · max" });
  expect(signInVerdict({ ...HEALTHY, apiKeySource: "oauth" }).ok).toBe(true);
});

test("a reply from a non-first-party backend names the backend and does not read signed in", () => {
  const verdict = signInVerdict({ ...HEALTHY, account: { ...HEALTHY.account, apiProvider: "bedrock" } });
  expect(verdict.ok).toBe(false);
  expect(verdict.title).not.toContain("Signed in");
  expect(verdict.detail).toContain('"bedrock"');
});

test("an unexpected credential source is named and does not read signed in", () => {
  const verdict = signInVerdict({ ...HEALTHY, apiKeySource: ANTHROPIC_API_KEY_ENV });
  expect(verdict.ok).toBe(false);
  expect(verdict.detail).toContain(`"${ANTHROPIC_API_KEY_ENV}"`);
});

test("an absent account probe does not flag a backend nobody reported", () => {
  const { account: _probeFailed, ...bare } = HEALTHY;
  expect(signInVerdict(bare)).toEqual({ ok: true, title: "Signed in to the Claude subscription.", detail: null });
});
