// D298: a room preview's subject is a seat of that room. The wire's `subjectCharacterId` reaches the host's card and
// Utility spend only for a present member naming a seated character; anyone else reads not-found before any spend.
// @subject packages/server/src/transport/trpc/routers/imagery.ts
// @subject packages/server/src/domain/chat/verbs/imagery-room-access.ts

import { createCharacterSchema } from "@orb/contracts/character";
import { AUTH_FALLBACK_KEY, AUTH_MODE_KEY } from "@orb/contracts/identity";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  seedCorpusActors,
} from "@orb/testkit/node/composed";
import { vi } from "vitest";

const EXTRACTED = "seated subject keywords";
const NOT_FOUND = { code: "NOT_FOUND" } as const;

test("a preview subject funds the host's extraction only for a present member naming a seated character", async () => {
  const physical = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: EXTRACTED,
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  const completions: Request[] = [];
  await using root = await createServerHarness({
    env: { [AUTH_MODE_KEY]: "forward-header", [AUTH_FALLBACK_KEY]: "deny" },
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "POST" && new URL(request.url).pathname.endsWith("/chat/completions")) {
        completions.push(request.clone());
      }
      return await physical.execute(request);
    },
  });
  const { owner: host, secondUserId } = await seedCorpusActors(root);
  const member = await root.principalFor(secondUserId);
  const outsider = await root.principalFor((await root.actor()).id);
  const hostCaller = await root.internalCallerFor(host.userId);
  const memberCaller = await root.internalCallerFor(member.userId);
  const outsiderCaller = await root.internalCallerFor(outsider.userId);
  const character = (caller: typeof hostCaller, handle: string): ReturnType<typeof hostCaller.character.create> =>
    caller.character.create({ input: createCharacterSchema.parse({ handle, name: handle, description: `${handle} description.` }) });
  const seated = await character(hostCaller, "seated-subject");
  const unseated = await character(hostCaller, "unseated-subject");
  const memberOwned = await character(memberCaller, "member-owned-subject");
  const { chat } = await hostCaller.chat.startChat({ characterIds: [seated.id], opening: "none" });
  await hostCaller.chat.commitMessage({ chatId: chat.id, content: "The seated subject waits by the door.", timeZone: UTC_TIME_ZONE });
  const invite = await hostCaller.invites.createInvite({ chatId: chat.id, input: { invitedHandle: member.handle } });
  await memberCaller.invites.acceptInvite({ inviteId: invite.invite.id });
  await root.settleBackground();

  const getCard = vi.spyOn(root.services.character, "getCard");
  const preview = (caller: typeof hostCaller, subjectCharacterId: typeof seated.id): ReturnType<typeof hostCaller.imagery.extractPrompt> =>
    caller.imagery.extractPrompt({ chatId: chat.id, mode: "character", subjectCharacterId, timeZone: UTC_TIME_ZONE });

  await expect(preview(outsiderCaller, seated.id)).rejects.toMatchObject(NOT_FOUND);
  await expect(preview(memberCaller, unseated.id)).rejects.toMatchObject(NOT_FOUND);
  await expect(preview(memberCaller, memberOwned.id)).rejects.toMatchObject(NOT_FOUND);
  expect(getCard).not.toHaveBeenCalled();
  expect(completions).toEqual([]);

  expect(await preview(memberCaller, seated.id)).toMatchObject({ prompt: EXTRACTED, source: "extracted" });
  expect(getCard).toHaveBeenCalledExactlyOnceWith({ principal: host, characterId: seated.id });
  expect(completions).toHaveLength(1);
});
