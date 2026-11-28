// A rule's dry run reads the TESTER's global variables. A live fire needs its owner to still hold the host seat, so only the owner's
// plane is ever read there; a dry run by a later host that read the owner's plane would hand the former host's private globals to
// whoever the seat moved to.
// @subject packages/server/src/domain/automation/verbs/test-rule.ts

import { createBookSchema } from "@orb/contracts/world-info";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness, seedChatInvite, seedCorpusActors } from "@orb/testkit/node/composed";
import { enabledRule } from "../runtime.fixtures.ts";

const KEY = "mood";
const OWNER_VALUE = "owner-calm";
const HOST_VALUE = "host-restless";

test("a dry run by a later host previews the host's own globals and never the rule owner's", async () => {
  await using root = await createServerHarness();
  const { owner, secondUserId } = await seedCorpusActors(root);
  const later = await root.principalFor(secondUserId);
  const { chat } = await root.services.chat.startChat({ principal: owner, characterIds: [], opening: "none" });
  const book = await root.services.worldInfo.createBook({ principal: owner, input: createBookSchema.parse({ name: "Dry run witness" }) });
  await root.services.worldInfo.attachToChat({ principal: owner, chatId: chat.id, bookId: book.id });
  await root.services.automation.setGlobalVariable({ principal: owner, key: KEY, value: OWNER_VALUE });
  await root.services.automation.setGlobalVariable({ principal: later, key: KEY, value: HOST_VALUE });
  const rule = await enabledRule(root, {
    chatId: chat.id,
    name: "Reads a global",
    trigger: { bus: "chat", type: "chatOpened" },
    predicateCel: null,
    actions: [
      {
        type: "insert_world_info_entry",
        bookId: book.id,
        entryKey: "preview",
        keys: ["loom"],
        contentTemplate: `[{{getglobalvar::${KEY}}}]`,
        confirmFirst: false,
      },
    ],
  });

  // The positive control: the owner hosts, so the owner's own dry run reads the owner's plane.
  const byOwner = await root.services.automation.testRule({ principal: owner, ruleId: rule.id });
  expect(byOwner.arms).toEqual([{ type: "insert_world_info_entry", renderedPreview: `[${OWNER_VALUE}]` }]);

  const invitation = await seedChatInvite(root, { principal: owner, chatId: chat.id, input: { invitedHandle: later.handle } });
  await root.services.chat.acceptInvite({ principal: later, inviteId: invitation.inviteId });
  await root.services.chat.nominateHostHandoff({ principal: owner, chatId: chat.id, userId: later.userId });
  await root.services.chat.acceptHostHandoff({ principal: later, chatId: chat.id });

  const byLaterHost = await root.services.automation.testRule({ principal: later, ruleId: rule.id });
  expect(JSON.stringify(byLaterHost.arms)).not.toContain(OWNER_VALUE);
  expect(byLaterHost.arms).toEqual([{ type: "insert_world_info_entry", renderedPreview: `[${HOST_VALUE}]` }]);
});
