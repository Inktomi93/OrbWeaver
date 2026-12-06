// @subject packages/inference/src/backends/agent-sdk/env.ts
// A key's runtime directory follows the row's sign-in and whether ANY of its routes speaks agent-sdk, not the route the
// row leads with: a row that also speaks agent-sdk spawns children on that route, so its key keeps a directory (D372).

import type { AgentSdkAuth, ProviderDef } from "@orb/contracts/inference";
import { providerDefSchema } from "@orb/contracts/inference";
import { claudeRuntimeScopeOf } from "@orb/inference";
import { ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";

const ids = createSeededIds();
const CREDENTIAL = ids.typeId(ID_PREFIX.userCredential);

const MESSAGES_ROUTE = { wire: "anthropic-messages", apis: ["anthropic-messages"] } as const;

/** A row that leads with the Messages wire and, with `with-agent-sdk`, also speaks agent-sdk, signed in with `auth`. A
 *  row with no subprocess route is a hosted row, so it carries its fixed base URL. */
function messagesFirstRow(auth: AgentSdkAuth, routes: "with-agent-sdk" | "messages-only"): ProviderDef {
  const common = { id: "messages-then-agent-sdk", label: "messages then agent-sdk", auth, catalog: "builtin", metered: true } as const;
  return providerDefSchema.parse(
    routes === "with-agent-sdk"
      ? { ...common, routes: [MESSAGES_ROUTE, { wire: "agent-sdk", apis: ["agent-sdk"] }] }
      : { ...common, baseUrl: "https://messages.example.test", routes: [MESSAGES_ROUTE] },
  );
}

test("an API key on a row whose second route speaks agent-sdk keeps its own directory", () => {
  expect(claudeRuntimeScopeOf(messagesFirstRow("apiKey", "with-agent-sdk"), CREDENTIAL)).toEqual({ tool: "claude-api", credentialId: CREDENTIAL });
});

test("a subscription token on such a row runs in the owner's subscription directory", () => {
  expect(claudeRuntimeScopeOf(messagesFirstRow("oauthToken", "with-agent-sdk"), CREDENTIAL)).toEqual({ tool: "claude" });
});

test("a row with no agent-sdk route keeps no directory, whatever its sign-in", () => {
  // Positive control beside the absence: the same sign-in on a row that does speak agent-sdk has a directory.
  expect(claudeRuntimeScopeOf(messagesFirstRow("apiKey", "with-agent-sdk"), CREDENTIAL)).toBeDefined();
  expect(claudeRuntimeScopeOf(messagesFirstRow("apiKey", "messages-only"), CREDENTIAL)).toBeUndefined();
});
