// A chat-scoped rule on a library trigger acts only on its author's own library rows. The domain bus carries every
// account's edits, so another account's edit of the same kind, a room member's included, must not run the rule,
// spend its budget, reach its predicate or write a row in its fire log, even once the author no longer hosts.
// @subject packages/server/src/domain/automation/engine/dispatch.ts
// @subject packages/server/src/domain/automation/engine/fact-scope.ts

import type { DomainTriggerType } from "@orb/contracts/automation";
import { automationTriggerFor, DOMAIN_TRIGGER_TYPES } from "@orb/contracts/automation";
import { createCharacterSchema } from "@orb/contracts/character";
import type { Principal } from "@orb/contracts/identity";
import { createPersonaSchema } from "@orb/contracts/persona";
import { createBookSchema } from "@orb/contracts/world-info";
import { ID_PREFIX } from "@orb/kit/ids";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { expect, test } from "@orb/testkit/node";
import type { AuthModeRoot } from "@orb/testkit/node/auth";
import { createAuthModeRoot, mintMember, signIn } from "@orb/testkit/node/auth";
import { makeAssetBytes, seedChatInvite } from "@orb/testkit/node/composed";

const WITNESS_KEY = "edits";

interface LibraryEdit {
  /** The predicate that holds only when this trigger's fact names the edited row. */
  readonly namesSubject: string;
  /** `who` edits a row of their own through the production verb that raises this trigger. */
  readonly edit: (root: AuthModeRoot, who: Principal) => Promise<unknown>;
}

const LIBRARY_EDITS: Record<DomainTriggerType, LibraryEdit> = {
  "character.updated": {
    namesSubject: "has(event.character)",
    edit: async (root, who) => {
      // A seeded id carries an underscore separator, which a character handle refuses.
      const handle = root.ids.next("keeper").replace("_", "-");
      return await root.services.character.create({
        principal: who,
        input: createCharacterSchema.parse({ handle, name: "Lamp keeper", description: "Keeps the lamps." }),
      });
    },
  },
  "asset.created": {
    namesSubject: "has(event.assetId)",
    edit: async (root, who) =>
      await root.services.assets.store({
        principal: who,
        bytes: makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)),
        kind: "avatar",
        mime: "image/png",
        automationDepth: 0,
      }),
  },
  "persona.updated": {
    namesSubject: "has(event.personaId)",
    edit: async (root, who) => {
      const persona = await root.services.persona.create({ principal: who, input: createPersonaSchema.parse({ name: "Mara", description: "Plain." }) });
      return await root.services.persona.update({ principal: who, personaId: persona.id, input: { description: "Mara keeps the harbor ledger." } });
    },
  },
  "world-info.updated": {
    namesSubject: "has(event.worldBookId)",
    edit: async (root, who) => {
      const book = await root.services.worldInfo.createBook({ principal: who, input: createBookSchema.parse({ name: "Harbors" }) });
      return await root.services.worldInfo.updateBook({ principal: who, bookId: book.id, input: { name: "Ledger of harbors" } });
    },
  },
};

test.for(DOMAIN_TRIGGER_TYPES)("a chat-scoped %s rule acts only on its author's own edits, before and after a handoff", { tags: ["slow"] }, async (type) => {
  await using root = await createAuthModeRoot("local");
  await root.services.settings.updateAppSettings({ principal: await root.principalFor(root.ownerId), partial: { localMultiUser: true } });
  const author = (await signIn(root, await mintMember(root))).principal;
  const member = (await signIn(root, await mintMember(root))).principal;
  const stranger = (await signIn(root, await mintMember(root))).principal;
  // Each sign-in seeds the account's starter library in the background; it lands before the rule exists.
  await root.settleBackground();
  const { edit, namesSubject } = LIBRARY_EDITS[type];
  const { chat } = await root.services.chat.startChat({ principal: author, characterIds: [], opening: "none" });
  const invitation = await seedChatInvite(root, { principal: author, chatId: chat.id, input: { invitedHandle: member.handle } });
  await root.services.chat.acceptInvite({ principal: member, inviteId: invitation.inviteId });
  const rule = await root.services.automation.createRule({
    principal: author,
    timeZone: UTC_TIME_ZONE,
    chatId: chat.id,
    name: "Library witness",
    trigger: automationTriggerFor(type),
    predicateCel: namesSubject,
    actions: [{ type: "set_variable", scope: "global", key: WITNESS_KEY, op: "inc" }],
  });
  await root.services.automation.setRuleEnabled({ principal: author, ruleId: rule.id, enabled: true });

  const outcomes = async (viewer: Principal): Promise<readonly string[]> =>
    (await root.services.automation.listFires({ principal: viewer, ruleId: rule.id })).map((fire) => fire.outcome);

  // A member of the author's room editing their own library row is still not the author.
  await edit(root, member);
  await edit(root, stranger);
  await root.settleBackground();
  expect(await root.services.automation.getGlobalVariable({ principal: author, key: WITNESS_KEY })).toBeNull();
  expect(await outcomes(author)).toEqual([]);

  // The control: the same edit by the author reaches this rule through the same bus and fires it once.
  await edit(root, author);
  await root.settleBackground();
  expect(await root.services.automation.getGlobalVariable({ principal: author, key: WITNESS_KEY })).toBe("1");
  expect(await outcomes(author)).toEqual(["fired"]);

  // The author hands the room to the member. A stranger's edit must leave no trace in the new host's fire log:
  // an authority refusal written for it would tell that host when any account edits its library.
  await root.services.chat.nominateHostHandoff({ principal: author, chatId: chat.id, userId: member.userId });
  await root.services.chat.acceptHostHandoff({ principal: member, chatId: chat.id });
  await edit(root, stranger);
  await root.settleBackground();
  expect(await outcomes(member)).toEqual(["fired"]);

  // The control: the author's own edit still reaches the rule, and the lost host authority refuses it.
  await edit(root, author);
  await root.settleBackground();
  expect(await outcomes(member)).toEqual(["authority_refused", "fired"]);
});
