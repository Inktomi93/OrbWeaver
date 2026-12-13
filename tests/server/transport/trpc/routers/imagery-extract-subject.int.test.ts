// D298: a room preview's subject is a seat of that room. The wire's `subjectCharacterId` reaches the host's card and
// Utility spend only for a present member naming a seated character; anyone else reads not-found before any spend. A
// caption mode reads the subject's avatar before any extraction, so there the room check is the only gate before the card.
// @subject packages/server/src/transport/trpc/routers/imagery.ts
// @subject packages/server/src/domain/chat/verbs/imagery-room-access.ts

import { createCharacterSchema } from "@orb/contracts/character";
import { AUTH_FALLBACK_KEY, AUTH_MODE_KEY } from "@orb/contracts/identity";
import { MULTIMODAL_MODES } from "@orb/contracts/imagery";
import { ID_PREFIX } from "@orb/kit/ids";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  makeAssetBytes,
  seedCallerInvite,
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
  const character = (caller: typeof hostCaller, handle: string, avatarAssetId?: string): ReturnType<typeof hostCaller.character.create> =>
    caller.character.create({ input: createCharacterSchema.parse({ handle, name: handle, description: `${handle} description.`, avatarAssetId }) });
  // An avatar keeps a caption mode on its caption path; without one it falls back to extraction and its later gate.
  const avatar = await root.services.assets.store({
    automationDepth: 0,
    principal: host,
    bytes: makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)),
    kind: "avatar",
    mime: "image/png",
    enforceMagic: true,
  });
  const seated = await character(hostCaller, "seated-subject", avatar.assetId);
  const unseated = await character(hostCaller, "unseated-subject");
  const memberOwned = await character(memberCaller, "member-owned-subject");
  const { chat } = await hostCaller.chat.startChat({ characterIds: [seated.id], opening: "none" });
  await hostCaller.chat.commitMessage({ chatId: chat.id, content: "The seated subject waits by the door.", timeZone: UTC_TIME_ZONE });
  const invite = await seedCallerInvite(hostCaller, { chatId: chat.id, input: { invitedHandle: member.handle } });
  await memberCaller.invites.acceptInvite({ inviteId: invite.inviteId });
  await root.settleBackground();

  // A member's preview runs as the room host on the Principal the host resolver builds from the stored row, never as a
  // request: the consent read proves the host, and the spend charges that host, not the member's request.
  const hostRunAs = await root.principalFor(host.userId);
  // The extraction path reads the subject through `getCard`; the caption path reads it through `get`, then its avatar bytes.
  const getCard = vi.spyOn(root.services.character, "getCard");
  const getCharacter = vi.spyOn(root.services.character, "get");
  const readAvatar = vi.spyOn(root.services.assets, "readOwnedAssetBytes");
  type PreviewMode = Parameters<typeof hostCaller.imagery.extractPrompt>[0]["mode"];
  const preview = (
    caller: typeof hostCaller,
    subjectCharacterId: typeof seated.id,
    mode: PreviewMode = "character",
  ): ReturnType<typeof hostCaller.imagery.extractPrompt> =>
    caller.imagery.extractPrompt({ chatId: chat.id, mode, subjectCharacterId, timeZone: UTC_TIME_ZONE });

  await expect(preview(outsiderCaller, seated.id)).rejects.toMatchObject(NOT_FOUND);
  for (const mode of MULTIMODAL_MODES) {
    await expect(preview(outsiderCaller, seated.id, mode)).rejects.toMatchObject(NOT_FOUND);
  }
  await expect(preview(memberCaller, unseated.id)).rejects.toMatchObject(NOT_FOUND);
  await expect(preview(memberCaller, memberOwned.id)).rejects.toMatchObject(NOT_FOUND);
  expect(getCard).not.toHaveBeenCalled();
  expect(getCharacter).not.toHaveBeenCalled();
  expect(readAvatar).not.toHaveBeenCalled();
  expect(completions).toEqual([]);

  expect(await preview(memberCaller, seated.id)).toMatchObject({ prompt: EXTRACTED, source: "extracted" });
  expect(getCard).toHaveBeenCalledExactlyOnceWith({ principal: hostRunAs, characterId: seated.id });
  expect(completions).toHaveLength(1);

  // The same seated subject on a caption mode reads the host's card and captions its avatar for an admitted member.
  expect(await preview(memberCaller, seated.id, "character_multimodal")).toMatchObject({ prompt: EXTRACTED, source: "captioned" });
  expect(getCharacter).toHaveBeenCalledExactlyOnceWith({ principal: hostRunAs, characterId: seated.id });
  expect(readAvatar).toHaveBeenCalledExactlyOnceWith(hostRunAs, avatar.assetId);
  expect(completions).toHaveLength(2);
});
