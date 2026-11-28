// A chat-scoped rule on a library trigger acts only on its author's own library rows. The domain bus carries every
// account's edits, so another account's edit of the same kind must not run the rule, spend its budget or reach its
// predicate.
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
import { makeAssetBytes } from "@orb/testkit/node/composed";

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
    edit: async (root, who) =>
      await root.services.character.create({
        principal: who,
        input: createCharacterSchema.parse({ handle: "lamp-keeper", name: "Lamp keeper", description: "Keeps the lamps." }),
      }),
  },
  "asset.created": {
    namesSubject: "has(event.assetId)",
    edit: async (root, who) =>
      await root.services.assets.store({ principal: who, bytes: makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)), kind: "avatar", mime: "image/png" }),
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

test.for(DOMAIN_TRIGGER_TYPES)("a chat-scoped %s rule ignores another account's edit and fires on its author's own", async (type) => {
  await using root = await createAuthModeRoot("local");
  const author = (await signIn(root, await mintMember(root))).principal;
  const stranger = (await signIn(root, await mintMember(root))).principal;
  // Each sign-in seeds the account's starter library in the background; it lands before the rule exists.
  await root.settleBackground();
  const { edit, namesSubject } = LIBRARY_EDITS[type];
  const { chat } = await root.services.chat.startChat({ principal: author, characterIds: [], opening: "none" });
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

  await edit(root, stranger);
  await root.settleBackground();
  expect(await root.services.automation.getGlobalVariable({ principal: author, key: WITNESS_KEY })).toBeNull();
  expect(await root.services.automation.listFires({ principal: author, ruleId: rule.id })).toEqual([]);

  // The control: the same edit by the author reaches this rule through the same bus and fires it once.
  await edit(root, author);
  await root.settleBackground();
  expect(await root.services.automation.getGlobalVariable({ principal: author, key: WITNESS_KEY })).toBe("1");
  expect((await root.services.automation.listFires({ principal: author, ruleId: rule.id })).map((fire) => fire.outcome)).toEqual(["fired"]);
});
