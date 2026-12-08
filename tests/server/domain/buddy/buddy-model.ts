// A scripted generation model that makes tool calls, created through the connection door the user's own settings use:
// the model a hatch form names, which the hatch judges and binds to the buddy role.

import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import type { UserConnectionId } from "@orb/kit/ids";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { CORPUS_PROVIDER_ENDPOINT, CORPUS_TEXT_MODEL } from "@orb/testkit/node/composed";

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;

/** The caller's own tool-calling connection of `window` tokens at the corpus endpoint, for a hatch to bind. */
export async function buddyModel(caller: Caller, window = 32_000): Promise<UserConnectionId> {
  const connection = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window }, tools: { parallel: false } },
      server: { detectServer: false },
    },
  });
  return connection.id;
}
