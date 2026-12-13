// A stored picture reaches the model only when the room itself placed it and its owner, the host included, is in the
// room's consent set, read off the real provider request on the composition root; fork and duplicate carry the placing link
// with the body that cites it. An owed turn whose host is disabled at drain never reaches the provider at all.
// @subject packages/server/src/domain/chat/verbs/resolve-media-ref.ts
// @subject packages/server/src/domain/chat/verbs/turn.ts
// @subject packages/server/src/domain/chat/verbs/fork.ts
// @subject packages/server/src/domain/chat/verbs/edit.ts
// @subject packages/server/src/domain/chat/substrate/owned-citations.ts
// @subject packages/server/src/domain/chat/persistence/message-asset-links.ts

import { createCharacterSchema } from "@orb/contracts/character";
import { TURN_HOST_UNAVAILABLE_OP_CODE } from "@orb/contracts/chat";
import type { Principal } from "@orb/contracts/identity";
import { handleSchema } from "@orb/contracts/identity";
import { CUSTOM_OPENAI_PROVIDER_ID, modelIdSchema, WIRE } from "@orb/contracts/inference";
import { assetIdsInContent, contentSpanRaw } from "@orb/kit/content";
import type { AssetId, ChatId, MessageId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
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
  makeAssetBytes,
  seedChatInvite,
  seedCorpusActors,
  seedInvitedChatParticipant,
} from "@orb/testkit/node/composed";

const PNG = "image/png";
const IMAGE_MODEL = modelIdSchema.parse("placement-image-v1");
const REPLY = "The keeper studies the ledger.";
/** The host's turn cue: it picks this turn's request out of every chat completion the box sends. */
const TURN_CUE = "Describe what the room has shown you.";

interface Box extends AsyncDisposable {
  readonly root: ServerTestHarness;
  readonly host: Principal;
  readonly member: Principal;
  readonly chatBodies: readonly string[];
  readonly images: Uint8Array[];
}

/** A vision-capable chat model and an image model on one scripted provider that records every chat request body. */
async function openBox(): Promise<Box> {
  const chatBodies: string[] = [];
  const images: Uint8Array[] = [];
  const wire = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL, IMAGE_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: (body) => {
      chatBodies.push(body);
      return REPLY;
    },
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images,
  });
  await using construction = new AsyncDisposableStack();
  const root = construction.use(await createServerHarness({ startJobs: false, providerFetch: wire.execute }));
  const { owner, secondUserId } = await seedCorpusActors(root);
  const imageConnection = await root.services.connection.create({
    principal: owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: IMAGE_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { context: { window: 32_000 }, output: { modalities: ["text", "image"] } },
      server: { detectServer: false },
      routes: [
        { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { images: "images-api" } },
        { route: { wire: WIRE.openaiCompat, api: null, path: null }, features: { images: "images-api" } },
      ],
    },
  });
  await root.services.connection.setBinding({ principal: owner, task: "generateImage", connectionId: imageConnection.id });
  const lifetime = construction.move();
  return { root, host: owner, member: await root.principalFor(secondUserId), chatBodies, images, [Symbol.asyncDispose]: () => lifetime.disposeAsync() };
}

/** A room the host started, with `guests` admitted through the real invite. */
async function openRoom(box: Box, guests: readonly Principal[], handle = "placement-keeper"): Promise<ChatId> {
  const character = await box.root.services.character.create({
    principal: box.host,
    input: createCharacterSchema.parse({ handle, name: "Keeper", description: "A keeper reads the orbital ledger." }),
  });
  const room = await box.root.services.chat.startChat({ principal: box.host, characterIds: [character.id], opening: "none" });
  for (const guest of guests) {
    await admit(box, room.chat.id, guest);
  }
  return room.chat.id;
}

async function admit(box: Box, chatId: ChatId, guest: Principal): Promise<void> {
  const invite = await seedChatInvite(box.root, {
    principal: box.host,
    chatId,
    input: { invitedHandle: guest.handle },
  });
  await seedInvitedChatParticipant(box.root, { principal: guest, inviteId: invite.inviteId });
}

async function store(box: Box, owner: Principal, kind: "attachment" | "gallery"): Promise<AssetId> {
  const bytes = makeAssetBytes(box.root.idSource.typeId(ID_PREFIX.asset));
  return (await box.root.services.assets.store({ automationDepth: 0, principal: owner, bytes, kind, mime: PNG })).assetId;
}

function quote(assetId: AssetId): string {
  return contentSpanRaw({ kind: "image", ref: { kind: "asset", assetId }, alt: "quoted" });
}

interface Post {
  readonly as: Principal;
  readonly content: string;
  /** Rides the send's own attachment door, which writes the link. */
  readonly attached?: readonly AssetId[];
}

/** Post without generating. */
async function say(box: Box, chatId: ChatId, post: Post): Promise<MessageId> {
  const outcome = await box.root.services.chat.commitMessage({ principal: post.as, chatId, content: post.content, attachmentAssetIds: post.attached ?? [] });
  const message = outcome.messages[0];
  if (message === undefined) {
    throw new Error("commitMessage returned no committed row");
  }
  return message.id;
}

/** A member's generated-picture post: the picture is the run-as host's, the post is the member's. */
async function generatedPost(box: Box, chatId: ChatId, as: Principal): Promise<{ readonly messageId: MessageId; readonly assetId: AssetId }> {
  box.images.push(makeAssetBytes(box.root.idSource.typeId(ID_PREFIX.asset)));
  const post = await box.root.services.chat.generateImage({
    signal: new AbortController().signal,
    principal: as,
    chatId,
    mode: "free",
    prompt: "The ledger at dusk.",
    n: 1,
    gallery: false,
  });
  const [assetId] = assetIdsInContent(post.content);
  if (assetId === undefined) {
    throw new Error("the generated post cites no picture");
  }
  return { messageId: post.id, assetId };
}

/** The `image_url` urls anywhere in one provider request body. */
function imageUrls(body: string): string[] {
  const urls: string[] = [];
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (typeof node !== "object" || node === null) {
      return;
    }
    const members: [string, unknown][] = Object.entries(node);
    for (const [key, value] of members) {
      if (key === "image_url" && typeof value === "object" && value !== null && "url" in value && typeof value.url === "string") {
        urls.push(value.url);
      } else {
        visit(value);
      }
    }
  };
  visit(JSON.parse(body));
  return urls;
}

/** The host runs a turn; answers the image parts its provider request carried. */
async function turnImageUrls(box: Box, chatId: ChatId): Promise<string[]> {
  const before = box.chatBodies.length;
  const outcome = await box.root.services.chat.send({ principal: box.host, chatId, content: TURN_CUE });
  expect(outcome.aborted).toBe(false);
  const turn = box.chatBodies.slice(before).filter((body) => body.includes(TURN_CUE));
  expect(turn).toHaveLength(1);
  return imageUrls(turn[0] ?? "");
}

/** A room the second account hosts, with a third account seated: the box owner stays the admin who can disable
 *  the host. */
async function memberHostedRoom(box: Box): Promise<{ readonly host: Principal; readonly player: Principal; readonly room: ChatId }> {
  const host = box.member;
  const created = await box.root.services.admin.createUser({
    principal: box.host,
    handle: handleSchema.parse("placement-player"),
    password: "placement-player-pw",
  });
  const player = await box.root.principalFor(created.id);
  const character = await box.root.services.character.create({
    principal: host,
    input: createCharacterSchema.parse({ handle: "placement-host-keeper", name: "Keeper", description: "A keeper reads the orbital ledger." }),
  });
  const room = (await box.root.services.chat.startChat({ principal: host, characterIds: [character.id], opening: "none" })).chat.id;
  const invite = await seedChatInvite(box.root, { principal: host, chatId: room, input: { invitedHandle: player.handle } });
  await seedInvitedChatParticipant(box.root, { principal: player, inviteId: invite.inviteId });
  return { host, player, room };
}

/** The data URI the resolver sends for a stored picture. */
async function wireUrl(box: Box, assetId: AssetId): Promise<string> {
  const bytes = await box.root.services.assets.loadAssetBytes(assetId);
  if (bytes === null) {
    throw new Error("the picture has no stored bytes");
  }
  return `data:${PNG};base64,${Buffer.from(bytes).toString("base64")}`;
}

test("a quote of another member's picture this room never placed rides as no image part, while the host's own attachment does", async () => {
  await using box = await openBox();
  const room = await openRoom(box, [box.member]);
  const elsewhere = await openRoom(box, [box.member], "placement-elsewhere");
  const attached = await store(box, box.host, "attachment");
  const hostsPrivate = await store(box, box.host, "gallery");
  const membersPrivate = await store(box, box.member, "gallery");
  const placedElsewhere = await store(box, box.host, "attachment");
  await say(box, elsewhere, { as: box.host, content: `Mine. ${quote(hostsPrivate)}`, attached: [placedElsewhere] });
  // Adjacent user rows: a merging wire folds the quotes into the host's attachment row.
  await say(box, room, { as: box.host, content: "", attached: [attached] });
  await say(box, room, { as: box.member, content: `Look at the host's pictures. ${quote(hostsPrivate)} ${quote(placedElsewhere)}` });
  await say(box, room, { as: box.host, content: `And the member's. ${quote(membersPrivate)}` });

  expect(await turnImageUrls(box, room)).toEqual([await wireUrl(box, attached)]);
});

test("a quote stops riding once the owner deletes the message that placed the picture", async () => {
  await using box = await openBox();
  const room = await openRoom(box, [box.member]);
  const attached = await store(box, box.host, "attachment");
  const posted = await say(box, room, { as: box.host, content: "", attached: [attached] });
  await say(box, room, { as: box.member, content: `Quoting the host. ${quote(attached)}` });
  const url = await wireUrl(box, attached);
  expect(await turnImageUrls(box, room)).toEqual([url, url]);

  await box.root.services.chat.deleteMessages({ principal: box.host, chatId: room, messageIds: [posted] });

  expect(await turnImageUrls(box, room)).toEqual([]);
});

test("a host's edit citing a member's picture in the member's row never reaches the wire, while the member's own edit does", async () => {
  await using box = await openBox();
  const room = await openRoom(box, [box.member]);
  const picture = await store(box, box.member, "gallery");
  const hostEdited = await say(box, room, { as: box.member, content: "Hello." });
  await box.root.services.chat.editMessage({ principal: box.host, chatId: room, messageId: hostEdited, content: `Hello. ${quote(picture)}` });
  expect(await box.root.services.assets.resolveChatAssetRefs(box.member.userId, room, [picture])).toEqual([]);
  expect(await turnImageUrls(box, room)).toEqual([]);

  const ownEdit = await say(box, room, { as: box.member, content: "Mine." });
  await box.root.services.chat.editMessage({ principal: box.member, chatId: room, messageId: ownEdit, content: `Mine. ${quote(picture)}` });

  expect((await box.root.services.assets.resolveChatAssetRefs(box.host.userId, room, [picture])).map((ref) => ref.assetId)).toEqual([picture]);
  const url = await wireUrl(box, picture);
  expect(await turnImageUrls(box, room)).toEqual([url, url]);
});

test("a disabled member's attachment stops riding to the model, and rides again once they are re-enabled", async () => {
  await using box = await openBox();
  const room = await openRoom(box, [box.member]);
  const attached = await store(box, box.member, "attachment");
  await say(box, room, { as: box.member, content: "", attached: [attached] });
  const url = await wireUrl(box, attached);
  expect(await turnImageUrls(box, room)).toEqual([url]);

  await box.root.services.admin.setEnabled({ principal: box.host, userId: box.member.userId, enabled: false });
  expect(await turnImageUrls(box, room)).toEqual([]);

  await box.root.services.admin.setEnabled({ principal: box.host, userId: box.member.userId, enabled: true });
  expect(await turnImageUrls(box, room)).toEqual([url]);
});

test("an owed turn whose host is disabled at drain drops and tells the member, while one re-enabled before the drain runs with the host's picture", async () => {
  await using box = await openBox();
  const { host, player, room } = await memberHostedRoom(box);
  const attached = await store(box, host, "attachment");
  await say(box, room, { as: host, content: "", attached: [attached] });
  const setHostEnabled = (enabled: boolean): Promise<unknown> => box.root.services.admin.setEnabled({ principal: box.host, userId: host.userId, enabled });
  const queue = async (): Promise<void> => {
    const sent = await box.root.services.chat.send({ principal: player, chatId: room, content: TURN_CUE });
    expect(sent.messages.map(({ role }) => role)).toEqual(["user"]);
  };

  // Queued while the host is offline, then the host is disabled before the boot drain reaches it.
  await queue();
  await setHostEnabled(false);
  const before = box.chatBodies.length;
  expect(await box.root.services.chat.drainDeferredTurns({ all: true })).toEqual({ ran: 0, dropped: 1 });
  expect(box.chatBodies.slice(before)).toEqual([]);
  const inbox = await box.root.services.notifications.list({ principal: player });
  expect(inbox.items.map(({ payload }) => payload)).toContainEqual({
    type: "deferred-turn-dropped",
    recipientUserId: player.userId,
    chatId: room,
    reason: "consent",
  });
  // The drop consumed the row: a re-enabled host's next drain finds nothing owed.
  expect(await box.root.services.chat.drainDeferredTurns({ all: true })).toEqual({ ran: 0, dropped: 0 });
  // A send while the host is disabled refuses with the host-unavailable reason, so nothing queues.
  await expect(box.root.services.chat.send({ principal: player, chatId: room, content: TURN_CUE })).rejects.toMatchObject({
    code: TURN_HOST_UNAVAILABLE_OP_CODE,
  });

  // Queued, disabled, then re-enabled before the drain: the owed turn runs, and the host's picture rides it.
  await setHostEnabled(true);
  await queue();
  await setHostEnabled(false);
  await setHostEnabled(true);
  const resumed = box.chatBodies.length;
  expect(await box.root.services.chat.drainDeferredTurns({ all: true })).toEqual({ ran: 1, dropped: 0 });
  const turn = box.chatBodies.slice(resumed).filter((body) => body.includes(TURN_CUE));
  expect(turn).toHaveLength(1);
  expect(imageUrls(turn[0] ?? "")).toEqual([await wireUrl(box, attached)]);
});

test("a member's turn in a room whose host is disabled refuses with the host-unavailable reason before any provider request, and runs once the host is re-enabled", async () => {
  await using box = await openBox();
  const { host, player, room } = await memberHostedRoom(box);
  // The host's own send runs live, so the room has a reply to regenerate.
  const sent = await box.root.services.chat.send({ principal: host, chatId: room, content: TURN_CUE });
  const reply = sent.messages.find(({ role }) => role === "assistant");
  if (reply === undefined) {
    throw new Error("the host's turn committed no reply");
  }
  const { chat } = box.root.services;
  const swipe = (): ReturnType<typeof chat.swipe> => chat.swipe({ principal: player, chatId: room, messageId: reply.id });
  // Every member turn verb that resolves the room refuses alike.
  const turns: Readonly<Record<string, () => Promise<unknown>>> = {
    send: () => chat.send({ principal: player, chatId: room, content: TURN_CUE }),
    commitMessage: () => chat.commitMessage({ principal: player, chatId: room, content: TURN_CUE }),
    swipe,
    continueTurn: () => chat.continueTurn({ principal: player, chatId: room, messageId: reply.id }),
    generate: () => chat.generate({ principal: player, chatId: room }),
    impersonateStream: async () => {
      for await (const delta of chat.impersonateStream({ signal: new AbortController().signal, principal: player, chatId: room })) {
        throw new Error(`the refused impersonation streamed ${JSON.stringify(delta)}`);
      }
    },
  };

  await box.root.services.admin.setEnabled({ principal: box.host, userId: host.userId, enabled: false });
  const idle = box.chatBodies.length;
  for (const [verb, run] of Object.entries(turns)) {
    await expect(run(), verb).rejects.toMatchObject({ code: TURN_HOST_UNAVAILABLE_OP_CODE });
  }
  expect(box.chatBodies.slice(idle)).toEqual([]);
  // The room still reads as the member's own: the refusal moved no canon.
  expect((await chat.listMessages({ principal: player, chatId: room })).messages.map(({ id }) => id)).toEqual(sent.messages.map(({ id }) => id));

  await box.root.services.admin.setEnabled({ principal: box.host, userId: host.userId, enabled: true });
  const resumed = box.chatBodies.length;
  expect((await swipe()).aborted).toBe(false);
  expect(box.chatBodies.slice(resumed).filter((body) => body.includes(TURN_CUE))).toHaveLength(1);
});

test("a send links the typed pictures its author owns and never another member's", async () => {
  await using box = await openBox();
  const room = await openRoom(box, [box.member]);
  const own = await store(box, box.member, "gallery");
  const hosts = await store(box, box.host, "gallery");
  await say(box, room, { as: box.member, content: `Mine ${quote(own)} and the host's ${quote(hosts)}` });

  expect(await turnImageUrls(box, room)).toEqual([await wireUrl(box, own)]);
});

test("a plain-text asset id in the owner's own message places nothing", async () => {
  await using box = await openBox();
  const room = await openRoom(box, [box.member]);
  const picture = await store(box, box.host, "gallery");
  await say(box, room, { as: box.host, content: `id asset:${picture} only` });
  await say(box, room, { as: box.member, content: `Quote. ${quote(picture)}` });

  expect(await turnImageUrls(box, room)).toEqual([]);
});

test("a fork drops a link its copied body no longer cites", async () => {
  await using box = await openBox();
  const room = await openRoom(box, [box.member]);
  const attached = await store(box, box.host, "attachment");
  const posted = await say(box, room, { as: box.host, content: "", attached: [attached] });
  await box.root.services.chat.editMessage({ principal: box.host, chatId: room, messageId: posted, content: "No picture now." });
  const fork = (await box.root.services.chat.forkChat({ principal: box.host, chatId: room })).chat.id;
  await admit(box, fork, box.member);

  expect(await box.root.services.assets.resolveChatAssetRefs(box.member.userId, fork, [attached])).toEqual([]);
});

test("a duplicate drops a link its copied body no longer cites", async () => {
  await using box = await openBox();
  const room = await openRoom(box, [box.member]);
  const attached = await store(box, box.host, "attachment");
  const posted = await say(box, room, { as: box.host, content: "", attached: [attached] });
  await box.root.services.chat.editMessage({ principal: box.host, chatId: room, messageId: posted, content: "No picture now." });
  await box.root.services.chat.duplicateMessage({ principal: box.host, chatId: room, messageId: posted });
  await box.root.services.chat.deleteMessages({ principal: box.host, chatId: room, messageIds: [posted] });

  expect(await box.root.services.assets.resolveChatAssetRefs(box.member.userId, room, [attached])).toEqual([]);
});

test("a member's generated post sends the host-owned picture through its link", async () => {
  await using box = await openBox();
  const room = await openRoom(box, [box.member]);
  const post = await generatedPost(box, room, box.member);
  expect((await box.root.services.assets.assetCasRefById(post.assetId))?.ownerId).toBe(box.root.ownerId);

  expect(await turnImageUrls(box, room)).toEqual([await wireUrl(box, post.assetId)]);
});

test("a fork carries the link: the copied picture renders for a fork member and rides to the model", async () => {
  await using box = await openBox();
  const room = await openRoom(box, [box.member]);
  const post = await generatedPost(box, room, box.member);
  const url = await wireUrl(box, post.assetId);
  expect(await turnImageUrls(box, room)).toEqual([url]);

  const fork = (await box.root.services.chat.forkChat({ principal: box.host, chatId: room })).chat.id;
  await admit(box, fork, box.member);

  expect((await box.root.services.assets.resolveChatAssetRefs(box.member.userId, fork, [post.assetId])).map((ref) => ref.assetId)).toEqual([post.assetId]);
  expect(await turnImageUrls(box, fork)).toEqual([url]);
});

test("a duplicate carries the link: with the original deleted, the copy still renders for a member and rides", async () => {
  await using box = await openBox();
  const room = await openRoom(box, [box.member]);
  const post = await generatedPost(box, room, box.member);
  await box.root.services.chat.duplicateMessage({ principal: box.member, chatId: room, messageId: post.messageId });
  await box.root.services.chat.deleteMessages({ principal: box.member, chatId: room, messageIds: [post.messageId] });

  expect((await box.root.services.assets.resolveChatAssetRefs(box.member.userId, room, [post.assetId])).map((ref) => ref.assetId)).toEqual([post.assetId]);
  expect(await turnImageUrls(box, room)).toEqual([await wireUrl(box, post.assetId)]);
});
