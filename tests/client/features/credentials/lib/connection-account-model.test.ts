// The sign-in verdict reads the backend and key source the check reached, so a reply from the wrong route or under another
// credential than the row's own sign-in is not "signed in". The balance is offered only on a row that states a credit read.
import type { AgentSdkAuth } from "@orb/contracts/inference";
import {
  AGENT_SDK_AUTHS,
  builtinProvider,
  CUSTOM_OPENAI_PROVIDER_ID,
  declaredCapabilitySchema,
  OPENROUTER_PROVIDER_ID,
  providerDefSchema,
} from "@orb/contracts/inference";
import { ANTHROPIC_API_KEY_ENV } from "@orb/contracts/preset";
import type { VerifyAuthResult } from "@orb/contracts/providers";
import { FIRST_PARTY_API_PROVIDER } from "@orb/contracts/providers";
import { expect, test } from "@orb/testkit/node";
import { servesAccountCredits, signInAuthOf, signInVerdict, statedDiagnostics } from "#client/features/credentials/lib/connection-account-model.ts";

const HEALTHY: VerifyAuthResult = {
  ok: true,
  apiKeySource: "none",
  reply: "ok",
  costUsd: 0,
  account: { email: "owner@example.test", subscriptionType: "max", apiProvider: FIRST_PARTY_API_PROVIDER },
};

// Each sign-in's own key source, and the other sign-in's, which must not read as healthy on this row.
const KEY_SOURCES: Readonly<Record<AgentSdkAuth, { readonly own: string; readonly other: string }>> = {
  oauthToken: { own: "none", other: ANTHROPIC_API_KEY_ENV },
  apiKey: { own: ANTHROPIC_API_KEY_ENV, other: "none" },
};

test("a first-party subscription sign-in reads healthy with its account", () => {
  expect(signInVerdict("oauthToken", HEALTHY)).toEqual({ ok: true, title: "Signed in to the Claude subscription.", detail: "owner@example.test · max" });
  expect(signInVerdict("oauthToken", { ...HEALTHY, apiKeySource: "oauth" }).ok).toBe(true);
});

test.each(AGENT_SDK_AUTHS)("a %s row reads healthy only under its own key source, and names any other", (auth) => {
  const { own, other } = KEY_SOURCES[auth];
  expect(signInVerdict(auth, { ...HEALTHY, apiKeySource: own }).ok).toBe(true);
  const stray = signInVerdict(auth, { ...HEALTHY, apiKeySource: other });
  expect(stray.ok).toBe(false);
  expect(stray.detail).toContain(`"${other}"`);
});

test.each(AGENT_SDK_AUTHS)("a %s row whose runtime reported no key source does not read healthy, and says none was reported", (auth) => {
  const { apiKeySource: _unreported, ...silent } = HEALTHY;
  const verdict = signInVerdict(auth, silent);
  expect(verdict.ok).toBe(false);
  expect(verdict.detail).toContain("reported no credential source");
});

test("a reply from a non-first-party backend names the backend and does not read signed in", () => {
  const verdict = signInVerdict("oauthToken", { ...HEALTHY, account: { ...HEALTHY.account, apiProvider: "bedrock" } });
  expect(verdict.ok).toBe(false);
  expect(verdict.title).not.toContain("Signed in");
  expect(verdict.detail).toContain('"bedrock"');
});

test("an absent account probe does not flag a backend nobody reported", () => {
  const { account: _probeFailed, ...bare } = HEALTHY;
  expect(signInVerdict("oauthToken", bare)).toEqual({ ok: true, title: "Signed in to the Claude subscription.", detail: null });
});

test("the balance is offered on each row that states a credit read, and on no other", () => {
  const [router, custom] = [builtinProvider(OPENROUTER_PROVIDER_ID), builtinProvider(CUSTOM_OPENAI_PROVIDER_ID)];
  if (router === undefined || custom === undefined) {
    throw new Error("the OpenRouter and custom rows are built in");
  }
  const billed = providerDefSchema.parse({
    ...custom,
    id: "billed-proxy",
    features: { ...custom.features, creditsPath: "/billing/credits", creditsReply: "openrouter" },
  });
  // A path whose reply shape the row does not state is not offered: another server's body cannot be read as OpenRouter's.
  const unshaped = providerDefSchema.parse({ ...custom, id: "unshaped-proxy", features: { ...custom.features, creditsPath: "/billing/credits" } });
  expect([router, custom, billed, unshaped].map((provider) => servesAccountCredits(provider, undefined))).toEqual([true, false, true, false]);
});

test("a connection's own diagnostics statement decides the account checks over its row's, as the server's dispatch does", () => {
  const [router, subscription] = [builtinProvider(OPENROUTER_PROVIDER_ID), builtinProvider("claude-sub")];
  if (router === undefined || subscription === undefined) {
    throw new Error("the OpenRouter and subscription rows are built in");
  }
  const stating = (diagnostics: string): { readonly declared: ReturnType<typeof declaredCapabilitySchema.parse> } => ({
    declared: declaredCapabilitySchema.parse({ server: { diagnostics } }),
  });
  const unstated = { declared: null };
  expect({
    rowCredits: servesAccountCredits(router, statedDiagnostics(unstated, undefined)),
    statedCredits: servesAccountCredits(router, statedDiagnostics(stating("anthropic"), undefined)),
    rowSignIn: signInAuthOf(subscription, statedDiagnostics(unstated, undefined)),
    statedSignIn: signInAuthOf(subscription, statedDiagnostics(stating("openai"), undefined)),
    // A detected server's statement reads under the connection's own.
    detected: servesAccountCredits(router, statedDiagnostics(unstated, { features: { diagnostics: "anthropic" } })),
    declaredOverDetected: servesAccountCredits(router, statedDiagnostics(stating("openai"), { features: { diagnostics: "anthropic" } })),
  }).toEqual({ rowCredits: true, statedCredits: false, rowSignIn: "oauthToken", statedSignIn: null, detected: false, declaredOverDetected: true });
});
