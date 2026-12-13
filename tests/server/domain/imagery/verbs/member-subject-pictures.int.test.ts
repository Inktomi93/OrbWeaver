// @subject packages/server/src/domain/imagery/verbs/generate-picture.ts
// @subject packages/server/src/domain/chat/verbs/imagery-room-access.ts
// @subject packages/server/src/domain/chat/verbs/extract-quiet.ts
// A room member's picture of a host character, through the tRPC door. The host's authority over the card, the avatar
// and the host's own pictures reaches a member only for a character the room seats, and only while the host's
// member-pictures switch is on; with it off a member's portrait refuses whether or not it names a subject. Every
// other subject refuses before a card read or a provider request, and a member's reuse finds only the pictures made in
// that room from the member's history floor on, a rejoin included. With the switch off a member's other pictures join
// no host character's gallery.
import { createCharacterSchema } from "@orb/contracts/character";
import { CHAT_NOT_HOST_OP_CODE, MEMBER_CHARACTER_PICTURES_OFF_OP_CODE } from "@orb/contracts/chat";
import type { Principal } from "@orb/contracts/identity";
import { ownFunderOf } from "@orb/contracts/identity";
import { IMAGERY_TEMPLATE_SLOT_IDS } from "@orb/contracts/imagery";
import { CUSTOM_OPENAI_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import type { CharacterId, ChatId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { CORPUS_PROVIDER_ENDPOINT, createServerHarness, makeAssetBytes, seedChatInvite, seedInvitedChatParticipant } from "@orb/testkit/node/composed";
import { vi } from "vitest";
import { proseOverrideFromLegacy } from "#contracts/prose-slot/index.ts";
import { HOST_KEY, HOST_MODEL, IMAGE_MODEL, physicalExecution, policyRoom } from "./imagery-policy-room.fixtures.ts";

const IMAGE_GENERATIONS_SUFFIX = "/images/generations";
const IMAGE_EDITS_SUFFIX = "/images/edits";
const CHAT_COMPLETIONS_SUFFIX = "/chat/completions";
const SCENE_KEYWORDS = "traveller, blue coat, loom";
const JOIN_GAP_MS = 60_000;

type RoomExecution = ReturnType<typeof physicalExecution>;

/** The room wire plus an images-api edit route, which the corpus provider does not serve. Each edit answers with the
 *  next queued picture and keeps its multipart body, so a case can find the avatar bytes it carried. `spends` counts
 *  the provider calls that cost money: a prompt, a generation or an edit. The case owns `wire`. */
function withEditRoute(wire: RoomExecution): {
  readonly execute: typeof fetch;
  readonly posts: (suffix: string) => Request[];
  readonly spends: () => number;
  readonly images: Uint8Array[];
  readonly edits: Uint8Array[];
} {
  const edits: Uint8Array[] = [];
  const execute: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "POST" && new URL(request.url).pathname.endsWith(IMAGE_EDITS_SUFFIX)) {
      wire.requests.push(request.clone());
      edits.push(new Uint8Array(await request.arrayBuffer()));
      const answer = wire.images.shift();
      if (answer === undefined) {
        throw new Error("an image edit arrived with no picture queued for it");
      }
      return Response.json({ created: 0, data: [{ ["b64_json"]: Buffer.from(answer).toString("base64") }] });
    }
    return await wire.execute(request);
  };
  const posts = (suffix: string): Request[] => wire.requests.filter((request) => new URL(request.url).pathname.endsWith(suffix));
  return {
    execute,
    posts,
    spends: () => posts(CHAT_COMPLETIONS_SUFFIX).length + posts(IMAGE_GENERATIONS_SUFFIX).length + posts(IMAGE_EDITS_SUFFIX).length,
    images: wire.images,
    edits,
  };
}

/** Rebind an owner's image role to an images-api model that edits, so an avatar reference is read and sent. */
async function bindEditingImageModel(root: ServerTestHarness, owner: Principal): Promise<void> {
  const editing = await root.services.connection.create({
    principal: owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: IMAGE_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { image: { edit: true }, context: { window: 32_000 }, output: { modalities: ["image"] } },
      server: { detectServer: false },
      routes: [
        { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { images: "images-api" } },
        { route: { wire: WIRE.openaiCompat, api: null, path: null }, features: { images: "images-api" } },
      ],
    },
  });
  await root.services.connection.setBinding({ principal: owner, task: "generateImage", connectionId: editing.id });
}

async function ownCharacter(root: ServerTestHarness, owner: Principal, handle: string, name: string): Promise<CharacterId> {
  return (await root.services.character.create({ principal: owner, input: createCharacterSchema.parse({ handle, name, description: `${name}.` }) })).id;
}

type PictureRequest = Parameters<Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>["chat"]["generateImage"]>[0];

function pictureRequest(chatId: ChatId, subjectCharacterId: CharacterId): PictureRequest {
  return { chatId, mode: "character", subjectCharacterId, gallery: false, timeZone: UTC_TIME_ZONE };
}

function assetIdsIn(content: string): readonly string[] {
  return [...content.matchAll(/asset:([a-z_0-9]+)/gu)].map((match) => match[1] ?? "");
}

test("a member's picture of a seated host character reads the host's card and avatar, is the host's, and reuses only that room's pictures", async () => {
  using execution = physicalExecution([SCENE_KEYWORDS, SCENE_KEYWORDS]);
  const wire = withEditRoute(execution);
  await using root = await createServerHarness({ startJobs: false, providerFetch: wire.execute, secretBoxKey: Buffer.alloc(32, 3) });
  const room = await policyRoom(root);
  await bindEditingImageModel(root, room.host);
  const hostCaller = await root.internalCallerFor(room.host.userId);
  const memberCaller = await root.internalCallerFor(room.member.userId);
  // The host's own room with the same character: its picture is the host's, made outside the member's room.
  const { chat: elsewhere } = await hostCaller.chat.startChat({ characterIds: [room.character.id], opening: "none" });
  await root.services.chat.commitMessage({ principal: room.host, chatId: elsewhere.id, content: "The traveller waits alone." });
  await root.settleBackground();

  wire.images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
  const hostsOwn = assetIdsIn((await hostCaller.chat.generateImage(pictureRequest(elsewhere.id, room.character.id))).content);
  expect(hostsOwn).toHaveLength(1);
  expect(wire.posts(IMAGE_GENERATIONS_SUFFIX)).toHaveLength(1);

  // The member's first picture misses the host's picture from the other room and spends a fresh one, conditioned on the
  // host's avatar.
  wire.images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
  const getCard = vi.spyOn(root.services.character, "get");
  const first = await memberCaller.chat.generateImage({ ...pictureRequest(room.chat.id, room.character.id), useAvatarReference: true });
  expect(first.authorUserId).toBe(room.member.userId);
  const drawn = assetIdsIn(first.content);
  expect(drawn).toHaveLength(1);
  expect(drawn).not.toEqual(hostsOwn);
  expect(wire.posts(CHAT_COMPLETIONS_SUFFIX)).toHaveLength(2);
  expect(wire.edits).toHaveLength(1);
  expect(Buffer.from(wire.edits[0] ?? new Uint8Array()).includes(Buffer.from(room.avatarBytes))).toBe(true);
  // The reuse gate and the avatar gate read the card, both as the host.
  expect(getCard.mock.calls.map(([params]) => params.principal.userId)).toEqual([room.host.userId, room.host.userId]);
  const stored = await root.services.assets.listOwned({ principal: room.host, kinds: ["generated"], limit: 10 });
  const membersPicture = stored.filter(({ assetId }) => drawn.includes(assetId));
  expect(membersPicture).toHaveLength(1);
  for (const { assetId } of membersPicture) {
    expect(await hostCaller.imagery.readProvenance({ assetId })).toMatchObject({ subjectCharacterId: room.character.id });
    expect(await memberCaller.imagery.readProvenance({ assetId })).toBeNull();
  }

  // The same ask again is the room's own picture: reused, no provider request.
  const spent = wire.spends();
  const again = await memberCaller.chat.generateImage(pictureRequest(room.chat.id, room.character.id));
  expect(assetIdsIn(again.content)).toEqual(drawn);
  expect(wire.spends()).toBe(spent);
});

test("a member's subject the room does not seat is refused before any card read or spend, whoever owns it and wherever it sits", async () => {
  using execution = physicalExecution([SCENE_KEYWORDS]);
  const wire = withEditRoute(execution);
  await using root = await createServerHarness({ startJobs: false, providerFetch: wire.execute, secretBoxKey: Buffer.alloc(32, 3) });
  const room = await policyRoom(root);
  const hostCaller = await root.internalCallerFor(room.host.userId);
  const memberCaller = await root.internalCallerFor(room.member.userId);
  const stranger = await root.requestPrincipalFor((await root.actor()).id);
  const unseated = await ownCharacter(root, room.host, "host-unseated", "Archivist");
  const seatedElsewhere = await ownCharacter(root, room.host, "host-elsewhere", "Ferryman");
  await hostCaller.chat.startChat({ characterIds: [seatedElsewhere], opening: "none" });
  const strangers = await ownCharacter(root, stranger, "stranger-own", "Courier");
  const { chat: strangerRoom } = await root.services.chat.startChat({ principal: stranger, characterIds: [strangers], opening: "none" });
  // The member sits in the stranger's room too, so its character is seated somewhere the member can see.
  const invite = await seedChatInvite(root, { principal: stranger, chatId: strangerRoom.id, input: { invitedHandle: room.member.handle } });
  await seedInvitedChatParticipant(root, { principal: room.member, inviteId: invite.inviteId });
  await root.settleBackground();

  const getCard = vi.spyOn(root.services.character, "get");
  const spent = wire.spends();
  for (const subject of [unseated, seatedElsewhere, strangers]) {
    const unseatedSubject = { code: "NOT_FOUND", cause: { ref: { kind: "character", id: subject } } };
    await expect(memberCaller.chat.generateImage({ ...pictureRequest(room.chat.id, subject), prompt: "a portrait" })).rejects.toMatchObject(unseatedSubject);
    await expect(
      memberCaller.imagery.extractPrompt({ chatId: room.chat.id, mode: "character", subjectCharacterId: subject, timeZone: UTC_TIME_ZONE }),
    ).rejects.toMatchObject(unseatedSubject);
  }
  expect(getCard).not.toHaveBeenCalled();
  expect(wire.spends()).toBe(spent);

  // The seated character on the same wire reaches the host's card and the provider.
  wire.images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
  const posted = await memberCaller.chat.generateImage(pictureRequest(room.chat.id, room.character.id));
  expect(assetIdsIn(posted.content)).toHaveLength(1);
  expect(getCard).toHaveBeenCalledWith(
    expect.objectContaining({ principal: expect.objectContaining({ userId: room.host.userId }), characterId: room.character.id }),
  );
});

test("with the host's switch off a member's portrait or preview refuses with its reason, named or not, and the host's own, a scene and a free one still run", async () => {
  using execution = physicalExecution([SCENE_KEYWORDS]);
  const wire = withEditRoute(execution);
  await using root = await createServerHarness({ startJobs: false, providerFetch: wire.execute, secretBoxKey: Buffer.alloc(32, 3) });
  const room = await policyRoom(root);
  const hostCaller = await root.internalCallerFor(room.host.userId);
  const memberCaller = await root.internalCallerFor(room.member.userId);
  expect((await memberCaller.chat.getChat({ chatId: room.chat.id })).memberCharacterPictures).toBe(true);

  await expect(memberCaller.chat.setMemberCharacterPictures({ chatId: room.chat.id, enabled: false })).rejects.toMatchObject({
    code: "BAD_REQUEST",
    cause: { code: CHAT_NOT_HOST_OP_CODE },
  });
  expect((await hostCaller.chat.getChat({ chatId: room.chat.id })).memberCharacterPictures).toBe(true);
  expect(await hostCaller.chat.setMemberCharacterPictures({ chatId: room.chat.id, enabled: false })).toBe(false);
  expect((await memberCaller.chat.getChat({ chatId: room.chat.id })).memberCharacterPictures).toBe(false);

  const spent = wire.spends();
  const subjectPicture = { ...pictureRequest(room.chat.id, room.character.id), prompt: "a portrait" };
  const switchedOff = { code: "BAD_REQUEST", cause: { code: MEMBER_CHARACTER_PICTURES_OFF_OP_CODE } };
  await expect(memberCaller.chat.generateImage(subjectPicture)).rejects.toMatchObject(switchedOff);
  await expect(
    memberCaller.imagery.extractPrompt({ chatId: room.chat.id, mode: "character", subjectCharacterId: room.character.id, timeZone: UTC_TIME_ZONE }),
  ).rejects.toMatchObject(switchedOff);
  // A portrait that names no one still portrays the room's first character, so it refuses too, before any spend.
  const subjectlessPortrait = { chatId: room.chat.id, mode: "character", gallery: false, timeZone: UTC_TIME_ZONE } as const;
  await expect(memberCaller.chat.generateImage(subjectlessPortrait)).rejects.toMatchObject(switchedOff);
  await expect(memberCaller.imagery.extractPrompt({ chatId: room.chat.id, mode: "face", timeZone: UTC_TIME_ZONE })).rejects.toMatchObject(switchedOff);
  expect(wire.spends()).toBe(spent);

  // A scene is not a portrait of anyone: it still runs as the host.
  wire.images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
  const scene = await memberCaller.chat.generateImage({ ...subjectlessPortrait, mode: "scenario" });
  expect(assetIdsIn(scene.content)).toHaveLength(1);

  wire.images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)), makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
  const subjectless = await memberCaller.chat.generateImage({
    chatId: room.chat.id,
    mode: "free",
    prompt: "the loom at dusk",
    gallery: false,
    timeZone: UTC_TIME_ZONE,
  });
  expect(assetIdsIn(subjectless.content)).toHaveLength(1);
  expect(assetIdsIn((await hostCaller.chat.generateImage(subjectPicture)).content)).toHaveLength(1);
  expect(wire.posts(IMAGE_GENERATIONS_SUFFIX)).toHaveLength(3);

  expect(await hostCaller.chat.setMemberCharacterPictures({ chatId: room.chat.id, enabled: true })).toBe(true);
  wire.images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
  expect(assetIdsIn((await memberCaller.chat.generateImage(subjectPicture)).content)).toHaveLength(1);
});

test("a member whose history starts at their join reuses only the room's pictures made after they joined", async () => {
  using execution = physicalExecution([SCENE_KEYWORDS, SCENE_KEYWORDS]);
  const wire = withEditRoute(execution);
  await using root = await createServerHarness({ startJobs: false, providerFetch: wire.execute, secretBoxKey: Buffer.alloc(32, 3) });
  const room = await policyRoom(root);
  const hostCaller = await root.internalCallerFor(room.host.userId);

  // The host's portrait, made before the newcomer joins.
  wire.images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
  const beforeJoin = assetIdsIn((await hostCaller.chat.generateImage(pictureRequest(room.chat.id, room.character.id))).content);
  expect(beforeJoin).toHaveLength(1);
  root.clock.advance(JOIN_GAP_MS);
  const newcomer = await root.requestPrincipalFor((await root.actor()).id);
  const invite = await seedChatInvite(root, { principal: room.host, chatId: room.chat.id, input: { invitedHandle: newcomer.handle } });
  await seedInvitedChatParticipant(root, { principal: newcomer, inviteId: invite.inviteId });
  const newcomerCaller = await root.internalCallerFor(newcomer.userId);

  // With the room's whole history visible, the earlier portrait is the newcomer's to reuse.
  const spent = wire.spends();
  expect(assetIdsIn((await newcomerCaller.chat.generateImage(pictureRequest(room.chat.id, room.character.id))).content)).toEqual(beforeJoin);
  expect(wire.spends()).toBe(spent);

  // Floored at the join, the newcomer misses it and spends a fresh portrait from the scene after the join.
  await root.services.chat.setMemberHistoryVisibility({ principal: room.host, chatId: room.chat.id, userId: newcomer.userId, visibility: "from-join" });
  await root.services.chat.commitMessage({ principal: newcomer, chatId: room.chat.id, content: "The newcomer studies the loom." });
  await root.settleBackground();
  wire.images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
  const afterJoin = assetIdsIn((await newcomerCaller.chat.generateImage(pictureRequest(room.chat.id, room.character.id))).content);
  expect(afterJoin).toHaveLength(1);
  expect(afterJoin).not.toEqual(beforeJoin);
  expect(wire.spends()).toBe(spent + 2);

  // A portrait made after the join is theirs to reuse.
  expect(assetIdsIn((await newcomerCaller.chat.generateImage(pictureRequest(room.chat.id, room.character.id))).content)).toEqual(afterJoin);
  expect(wire.spends()).toBe(spent + 2);
});

test("a floored member who leaves and rejoins reuses none of the portraits the host made while they were away", async () => {
  using execution = physicalExecution([SCENE_KEYWORDS, SCENE_KEYWORDS]);
  const wire = withEditRoute(execution);
  await using root = await createServerHarness({ startJobs: false, providerFetch: wire.execute, secretBoxKey: Buffer.alloc(32, 3) });
  const room = await policyRoom(root);
  const hostCaller = await root.internalCallerFor(room.host.userId);
  await root.services.chat.setMemberHistoryVisibility({ principal: room.host, chatId: room.chat.id, userId: room.member.userId, visibility: "from-join" });
  await root.services.chat.selfLeave({ principal: room.member, chatId: room.chat.id });

  root.clock.advance(JOIN_GAP_MS);
  wire.images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
  const whileAway = assetIdsIn((await hostCaller.chat.generateImage(pictureRequest(room.chat.id, room.character.id))).content);
  expect(whileAway).toHaveLength(1);

  root.clock.advance(JOIN_GAP_MS);
  const invite = await seedChatInvite(root, { principal: room.host, chatId: room.chat.id, input: { invitedHandle: room.member.handle } });
  await seedInvitedChatParticipant(root, { principal: room.member, inviteId: invite.inviteId });
  await root.services.chat.commitMessage({ principal: room.member, chatId: room.chat.id, content: "The traveller's friend returns to the loom." });
  await root.settleBackground();
  const memberCaller = await root.internalCallerFor(room.member.userId);

  const spent = wire.spends();
  wire.images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
  const afterRejoin = assetIdsIn((await memberCaller.chat.generateImage(pictureRequest(room.chat.id, room.character.id))).content);
  expect(afterRejoin).toHaveLength(1);
  expect(afterRejoin).not.toEqual(whileAway);
  expect(wire.spends()).toBe(spent + 2);
  // A portrait made after the rejoin is theirs to reuse.
  expect(assetIdsIn((await memberCaller.chat.generateImage(pictureRequest(room.chat.id, room.character.id))).content)).toEqual(afterRejoin);
  expect(wire.spends()).toBe(spent + 2);
});

test("with the host's switch off a member's scene, background and free pictures join no host character's gallery, and join the first character's once it is on", async () => {
  using execution = physicalExecution([SCENE_KEYWORDS, SCENE_KEYWORDS, SCENE_KEYWORDS, SCENE_KEYWORDS]);
  const wire = withEditRoute(execution);
  await using root = await createServerHarness({ startJobs: false, providerFetch: wire.execute, secretBoxKey: Buffer.alloc(32, 3) });
  const room = await policyRoom(root);
  const hostCaller = await root.internalCallerFor(room.host.userId);
  const memberCaller = await root.internalCallerFor(room.member.userId);
  const gallery = async (): Promise<number> => (await hostCaller.assets.listGallery({ subjectCharacterId: room.character.id, limit: 50 })).length;
  const draw = async (caller: typeof memberCaller, request: PictureRequest): Promise<void> => {
    wire.images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
    expect(assetIdsIn((await caller.chat.generateImage(request)).content), request.mode).toHaveLength(1);
  };
  const scene = { chatId: room.chat.id, mode: "scenario", timeZone: UTC_TIME_ZONE } as const;
  expect(await hostCaller.chat.setMemberCharacterPictures({ chatId: room.chat.id, enabled: false })).toBe(false);

  // The host's own picture still joins its character's gallery.
  await draw(hostCaller, scene);
  expect(await gallery()).toBe(1);

  await draw(memberCaller, scene);
  await draw(memberCaller, { ...scene, mode: "background" });
  await draw(memberCaller, { chatId: room.chat.id, mode: "free", prompt: "the loom at dusk", timeZone: UTC_TIME_ZONE });
  expect(await gallery()).toBe(1);

  expect(await hostCaller.chat.setMemberCharacterPictures({ chatId: room.chat.id, enabled: true })).toBe(true);
  await draw(memberCaller, scene);
  expect(await gallery()).toBe(2);
});

test("a lane that funds itself names a host character outside the room and its prompt never reads that character's name", async () => {
  const unseatedName = "Lantern-keeper Ysolde";
  using execution = physicalExecution([SCENE_KEYWORDS, SCENE_KEYWORDS]);
  const wire = withEditRoute(execution);
  await using root = await createServerHarness({ startJobs: false, providerFetch: wire.execute, secretBoxKey: Buffer.alloc(32, 3) });
  const room = await policyRoom(root);
  const unseated = await ownCharacter(root, room.host, "host-lantern", unseatedName);
  // The member funds its own extraction, as a plugin installer or a rule author does, under a template that names {{char}}.
  const own = await root.services.connection.create({
    principal: room.member,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: HOST_MODEL,
    allowBackground: true,
    declared: { kind: "generation", generation: { context: { window: 32_000 } }, server: { detectServer: false } },
  });
  await root.services.connection.setBinding({ principal: room.member, task: "summarize", connectionId: own.id });
  await bindEditingImageModel(root, room.member);
  wire.images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)), makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
  await root.services.settings.updateUserSettingsSection({
    principal: room.member,
    input: { section: "prose", patch: { [IMAGERY_TEMPLATE_SLOT_IDS.scenario]: proseOverrideFromLegacy("Paint the scene around {{char}}.") } },
  });
  const extract = (subjectCharacterId: CharacterId): ReturnType<ServerTestHarness["services"]["imagery"]["generatePicture"]> =>
    root.services.imagery.generatePicture({
      signal: new AbortController().signal,
      caller: room.member,
      chatId: room.chat.id,
      mode: "scenario",
      subjectCharacterId,
      automationDepth: 0,
      funder: ownFunderOf(room.member),
    });

  // The picture itself is not the subject; the prompt request is.
  expect((await extract(unseated)).images).toHaveLength(1);
  expect((await extract(room.character.id)).images).toHaveLength(1);
  const prompts = wire.posts(CHAT_COMPLETIONS_SUFFIX);
  expect(prompts.map((request) => request.headers.get("authorization"))).not.toContain(`Bearer ${HOST_KEY}`);
  const [outside, seated] = await Promise.all(prompts.map((request) => request.clone().text()));
  expect(outside).toContain("Paint the scene around .");
  expect(outside).not.toContain(unseatedName);
  expect(seated).toContain(`Paint the scene around ${room.character.name}.`);
});
