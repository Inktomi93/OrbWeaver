// @subject packages/inference/src/backends/agent-sdk/env.ts
// @subject packages/inference/src/backends/agent-sdk/index.ts
// @subject packages/inference/src/backends/agent-sdk/catalog.ts
// The shipped package's column of the agent-sdk child-credential cases: the same cases the rebuilt package runs
// (`tests/inference-next/backends/agent-sdk/child-credential.fixtures.ts` owns them), under the shipped runtime's root.
import { AGENT_SDK_AUTHS } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";
import {
  apiKeyConnectionsKeepApartDirs,
  childCarriesItsOwnCredential,
  otherSignInIsRefused,
  REFUSED_AGENT_SDK_AUTHS,
  reflectedApiKeyIsScrubbed,
} from "../../../inference-next/backends/agent-sdk/child-credential.fixtures.ts";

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
