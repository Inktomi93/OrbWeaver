// @subject packages/inference/src/plan/words.ts
// A word list expands only on a row one of whose offered routes both states the knobs and sends them: a route whose
// sampling plan carries neither word bias nor banned phrases cannot take the list, so it stays a hidden control there
// (D68) and the readout cannot call it taken. Entry: the runtime's word expansion, the same op a turn and the Word lists
// status mint through.
import { VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, generationCapability, wireConnection } from "./runtime.fixtures.ts";

const LIST = "Tells";
const PHRASE = "Ela";
const EFFECT = -50;

test("a list expands on a route whose plan sends word bias, and stays hidden on one whose plan sends none", async () => {
  await using root = await createRuntimeRoot();
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.wordLists.create({ name: LIST, effect: EFFECT, entries: [PHRASE] });
  const capability = generationCapability({ sampling: { logitBias: true, bannedStrings: true } });
  const expand = async (api: "responses" | "chat-completions"): Promise<unknown> => {
    const connection = await wireConnection(root, { task: "chat", providerId: VLLM_PROVIDER_ID, model: `local-${api}`, api, capability });
    return (await root.app.runtime.wordedIntent(connection, { wordLists: [LIST] }, null)).logitBias;
  };
  // The Responses route states the knobs but its plan sends only temperature and top_p.
  expect(await expand("responses")).toBeUndefined();
  // The control: the chat route's body carries word bias, so the list expands into it.
  expect(await expand("chat-completions")).toEqual({ [PHRASE]: EFFECT });
});
