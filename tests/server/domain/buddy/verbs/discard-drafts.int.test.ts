// @subject packages/server/src/domain/buddy/verbs/drafts.ts
// Turning a chat-area draft down (D364), through the tRPC door over a root whose buddy drafts through its production chat
// tool. A discarded draft is gone on the next review and nothing it proposed applied; it needs no grant; and a draft of
// another user answers as one that does not exist, so its id reveals nothing and the owner's draft keeps waiting.

import { spawn } from "node:child_process";
import type { AgentAction } from "@orb/contracts/identity";
import { BUDDY_TASK } from "@orb/contracts/inference";
import type { BuddyDraftId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { finiteReplies, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
} from "@orb/testkit/node/composed";
import { BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";
import { HOST_COMMAND_ACTION } from "#workbench/commands.ts";
import { buddyModel } from "../buddy-model.ts";

const USAGE = { promptTokens: 40, completionTokens: 8 };
const SLOW = { tags: ["slow" as const], timeout: 120_000 };
const DRAFT_GRANTS = [HOST_COMMAND_ACTION.check, "propose", "settings"] as const satisfies readonly AgentAction[];

type CorpusProviderCompletion = NonNullable<ReturnType<NonNullable<Parameters<typeof createCorpusProviderExecution>[0]["completion"]>>>;
type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;

// The id a card names its draft by.
const draftId = (path: string): BuddyDraftId => typeIdSchema(ID_PREFIX.buddyDraft).parse(path);

// The model drafts one settings change, then replies.
const draftPlan = (change: { readonly section: string; readonly key: string; readonly value: unknown }): CorpusProviderCompletion[] => [
  {
    text: "",
    toolCalls: [{ name: "draft_proposal", argumentsJson: JSON.stringify({ kind: "settings", json: JSON.stringify({ changes: [change] }) }) }],
    usage: USAGE,
  },
  { text: "Done.", toolCalls: [], usage: USAGE },
];

async function chatRoot(replies: { readonly take: () => CorpusProviderCompletion }): Promise<ServerTestHarness> {
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  return await createServerHarness({ pluginSpawn: spawn, providerFetch: (input, init) => provider.execute(new Request(input, init)), startJobs: false });
}

// A member whose hatched buddy holds `DRAFT_GRANTS` and is bound to the corpus connection.
async function memberWithBuddy(root: ServerTestHarness): Promise<Caller> {
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ connectionId: await buddyModel(caller) });
  await caller.buddy.setGrants({ actions: [...DRAFT_GRANTS] });
  const connection = await root.services.connection.create({
    principal: await root.principalFor(member.id),
    providerId: "custom-openai",
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
      features: { detectServer: false },
    },
  });
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id });
  return caller;
}

test("a discarded draft is gone on the next review and applies nothing, while the other draft keeps waiting and still applies", SLOW, async () => {
  using replies = finiteReplies("discard-drafts-own", [
    ...draftPlan({ section: "chat", key: "enterSends", value: false }),
    ...draftPlan({ section: "chat", key: "reasoningAutoCollapse", value: false }),
  ]);
  await using root = await chatRoot(replies);
  const caller = await memberWithBuddy(root);
  await caller.buddy.chat({ text: "Turn off enter to send." });
  await caller.buddy.chat({ text: "Stop collapsing reasoning." });
  const before = (await caller.settings.getUserSettings()).config.chat;
  const waiting = (await caller.buddy.reviewDrafts()).drafts;
  expect(waiting).toHaveLength(2);
  const turnedDown = present(waiting.find((card) => card.kind === "settings" && card.view.some((change) => change.key === "enterSends")));
  const kept = present(waiting.find((card) => card !== turnedDown));

  await caller.buddy.discardDrafts({ draftIds: [draftId(turnedDown.path)] });

  expect((await caller.buddy.reviewDrafts()).drafts).toEqual([kept]);
  expect((await caller.settings.getUserSettings()).config.chat).toEqual(before);
  // A discarded draft is not waiting any more, so it cannot be applied by an old card.
  await expect(caller.buddy.applyDrafts({ draftIds: [draftId(turnedDown.path)], timeZone: UTC_TIME_ZONE })).rejects.toMatchObject({
    cause: { code: BUDDY_OP_CODES.approvalStale },
  });
  // Positive control: discarding one draft left the other applying through the same door.
  await caller.buddy.applyDrafts({ draftIds: [draftId(kept.path)], timeZone: UTC_TIME_ZONE });
  expect((await caller.settings.getUserSettings()).config.chat).toEqual({ ...before, reasoningAutoCollapse: false });
});

test("a draft of another user, and an id no draft holds, are both refused as not found, and the owner's draft keeps waiting", SLOW, async () => {
  using replies = finiteReplies("discard-drafts-foreign", draftPlan({ section: "chat", key: "enterSends", value: false }));
  await using root = await chatRoot(replies);
  const owner = await memberWithBuddy(root);
  await owner.buddy.chat({ text: "Turn off enter to send." });
  const draft = present((await owner.buddy.reviewDrafts()).drafts[0]);
  const stranger = await memberWithBuddy(root);

  await expect(stranger.buddy.discardDrafts({ draftIds: [draftId(draft.path)] })).toThrowTRPCError("NOT_FOUND");
  expect((await owner.buddy.reviewDrafts()).drafts).toEqual([draft]);
  // The refusal is the one an id nobody holds gets, so it does not say whether the draft exists.
  const nobody = root.idSource.typeId(ID_PREFIX.buddyDraft);
  await expect(stranger.buddy.discardDrafts({ draftIds: [nobody] })).toThrowTRPCError("NOT_FOUND");
});
