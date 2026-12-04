// @subject packages/inference-next/src/backends/agent-sdk/env.ts
// @subject packages/inference-next/src/backends/agent-sdk/index.ts
// @subject packages/inference-next/src/backends/agent-sdk/catalog.ts
// The rebuilt package's column of the agent-sdk child-credential cases (child-credential.fixtures.ts owns them).
import { AGENT_SDK_AUTHS } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "../../roles/runtime.fixtures.ts";
import {
  apiKeyConnectionsKeepApartDirs,
  childCarriesItsOwnCredential,
  otherSignInIsRefused,
  REFUSED_AGENT_SDK_AUTHS,
  reflectedApiKeyIsScrubbed,
} from "./child-credential.fixtures.ts";

test.each(AGENT_SDK_AUTHS)("a %s row's child carries exactly its connection's credential, never one the host env holds", async (auth) => {
  await expect(childCarriesItsOwnCredential(createServerHarness, auth)).resolves.toBeUndefined();
});

test("two API-key connections on two keys run their children in two directories, neither the subscription's", async () => {
  await expect(apiKeyConnectionsKeepApartDirs(createServerHarness)).resolves.toBeUndefined();
});

test("an API key the runtime reflects reaches no listing reason, log line or thrown error", async () => {
  await expect(reflectedApiKeyIsScrubbed(createServerHarness)).resolves.toBeUndefined();
});

test.each(REFUSED_AGENT_SDK_AUTHS)("an agent-sdk row signing in with %s is refused before any child starts", async (auth) => {
  await expect(otherSignInIsRefused(createServerHarness, auth)).resolves.toBeUndefined();
});
