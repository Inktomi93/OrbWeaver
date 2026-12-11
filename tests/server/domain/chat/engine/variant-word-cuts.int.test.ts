// @subject packages/server/src/domain/chat/engine/engine.ts
// @subject packages/server/src/domain/chat/persistence/queries.ts
// @subject packages/server/src/domain/chat/persistence/canon-write.ts
// @subject packages/inference/src/backends/openai-compat/phrase-ban.ts
// @subject packages/server/src/domain/chat/verbs/fork.ts
// A reply the native phrase ban cut says so: every member reads how many phrases were cut and why, on the committed
// message and on the bus, and only the host's wire record names the phrases, since they are the host's preset text. A
// reply the ban never cut carries no count at all. The server's chat stream and tokenizer are the scripted edge; the
// ban, the engine, the store and the bus are the shipped ones. A member's fork drops the phrases, as it drops every
// host-plane field.

import type { MessageView } from "@orb/contracts/chat";
import { CHAT_NOT_HOST_OP_CODE } from "@orb/contracts/chat";
import type { Principal } from "@orb/contracts/identity";
import type { DeclaredCapability } from "@orb/contracts/inference";
import type { WordCut } from "@orb/contracts/word-lists";
import { WORD_EFFECT_BAN } from "@orb/contracts/word-lists";
import type { ChatId } from "@orb/kit/ids";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot } from "@orb/testkit/node/composed";
import { seedChatInvite } from "@orb/testkit/node/composed";
import type { OpenAiReply, OpenAiServer, RecordedRequest } from "@orb/testkit/node/helpers";
import { openAiServer, vllmTokenizeResponse } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { declareChat, declared, samplerRoom } from "../assembly/sampler-room.fixtures.ts";

const BANNED = "a testament to";
const PUSHED = "barely above";
const PUSH_EFFECT = -30;

// A server that runs the native ban: it takes token bias, continues a reply and counts tokens through vLLM's endpoint.
const BANNING: DeclaredCapability = ((): DeclaredCapability => {
  const base = declared({ phraseBan: true, tokenizeApi: "vllm", prefill: "continue-final-message" }, { temperature: { min: 0, max: 2 }, logitBias: true });
  return {
    ...base,
    generation: {
      ...base.generation,
      turns: { assistantPrefill: true, midConversationSystem: false, historySystemRows: false, roleHandlingFloor: "strict", explicitPromptCache: false },
    },
  };
})();

interface CutRoom {
  readonly h: ChatRoot;
  readonly member: Principal;
  readonly reply: MessageView;
}

/** The server's answers, one per chat request in order. */
function inOrder(replies: readonly OpenAiReply[]): () => OpenAiReply {
  let next = 0;
  return () => {
    const reply = replies[next];
    next += 1;
    return present(reply);
  };
}

/** A room whose preset bans {@link BANNED} and pushes {@link PUSHED} down, on a server that runs the native ban. */
async function bannedRoom(server: OpenAiServer): Promise<ChatRoot> {
  const h = await samplerRoom({
    params: {
      wordExtras: [
        { phrase: BANNED, effect: WORD_EFFECT_BAN },
        { phrase: PUSHED, effect: PUSH_EFFECT },
      ],
    },
    edge: async (request) => {
      const path = new URL(request.url).pathname;
      if (path.endsWith("/tokenize")) {
        const { prompt } = z.object({ prompt: z.string() }).parse(await request.json());
        return vllmTokenizeResponse(prompt);
      }
      return path.endsWith("/chat/completions") ? await server.execute(request) : undefined;
    },
  });
  await declareChat(h, BANNING);
  return h;
}

/** Seat a member, then run the host's turn. */
async function cutTurn(h: ChatRoot): Promise<CutRoom> {
  const member = await h.root.principalFor((await h.root.actor()).id);
  const invitation = await seedChatInvite(h.root, { principal: h.owner, chatId: h.chatId, input: { invitedHandle: member.handle } });
  await h.root.services.chat.acceptInvite({ principal: member, inviteId: invitation.inviteId });
  const outcome = await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Hello." });
  return { h, member, reply: present(outcome.messages.find((message) => message.role === "assistant")) };
}

async function memberReply(room: CutRoom): Promise<MessageView> {
  const { messages } = await room.h.root.services.chat.listMessages({ principal: room.member, chatId: room.h.chatId });
  return present(messages.find((message) => message.id === room.reply.id));
}

async function busText(room: CutRoom, principal: Principal): Promise<string> {
  return JSON.stringify(await room.h.root.services.chat.replayChatEvents({ principal, chatId: room.h.chatId }));
}

test("a reply the ban cut shows every member the counts, and only the host's wire record names the phrases", async () => {
  const chats: RecordedRequest[] = [];
  const replies: readonly OpenAiReply[] = [
    { content: "She smiled. A testament to love. He spoke barely above a whisper." },
    { content: " The", finish: "length" },
    { content: " end. He spoke barely above a whisper." },
    { content: " softly", finish: "length" },
    { content: "." },
  ];
  using server = openAiServer(chats, inOrder(replies), replies.length);
  await using h = await bannedRoom(server);
  const room = await cutTurn(h);
  expect(room.reply.content, "the premise: both phrases were cut and the reply asked again").toBe("She smiled. The end. He spoke softly.");

  const counts = { ban: 1, push: 1 };
  expect(room.reply.wordCuts).toStrictEqual(counts);
  expect((await memberReply(room)).wordCuts).toStrictEqual(counts);

  const expected: readonly WordCut[] = [
    { phrase: BANNED, reason: "ban" },
    { phrase: PUSHED, reason: "push" },
  ];
  const wire = await room.h.root.services.chat.getVariantWire({ principal: room.h.owner, chatId: room.h.chatId, variantId: room.reply.selectedVariantId });
  expect(wire.wordCuts).toStrictEqual(expected);
  await expect(
    room.h.root.services.chat.getVariantWire({ principal: room.member, chatId: room.h.chatId, variantId: room.reply.selectedVariantId }),
  ).rejects.toMatchObject({ code: CHAT_NOT_HOST_OP_CODE });

  // The bus reaches every member: it carries the counts and never a phrase.
  for (const principal of [room.h.owner, room.member]) {
    const bus = await busText(room, principal);
    expect(bus).toContain('"wordCuts":{"ban":1,"push":1}');
    expect(bus).not.toContain(BANNED);
    expect(bus).not.toContain(PUSHED);
  }
});

test("a reply the ban never cut carries no count, on the message, the bus or the wire record", async () => {
  const chats: RecordedRequest[] = [];
  const replies: readonly OpenAiReply[] = [{ content: "She smiled warmly." }];
  using server = openAiServer(chats, inOrder(replies), replies.length);
  await using h = await bannedRoom(server);
  const room = await cutTurn(h);
  expect(chats, "the premise: one request, nothing cut").toHaveLength(1);
  expect(room.reply).not.toHaveProperty("wordCuts");
  expect(await memberReply(room)).not.toHaveProperty("wordCuts");
  expect(await busText(room, room.member)).not.toContain("wordCuts");
  const wire = await room.h.root.services.chat.getVariantWire({ principal: room.h.owner, chatId: room.h.chatId, variantId: room.reply.selectedVariantId });
  expect(wire.wordCuts).toBeNull();
});

/** The fork's copy of the room's one assistant reply, as `principal` reads its wire record. */
async function forkedCuts(h: ChatRoot, principal: Principal, forkId: ChatId): Promise<readonly WordCut[] | null> {
  const { messages } = await h.root.services.chat.listMessages({ principal, chatId: forkId });
  const copied = present(messages.find((message) => message.role === "assistant"));
  return (await h.root.services.chat.getVariantWire({ principal, chatId: forkId, variantId: copied.selectedVariantId })).wordCuts;
}

test("a fork keeps the cut phrases for the room's host and drops them for a member, who never read them", async () => {
  const chats: RecordedRequest[] = [];
  const replies: readonly OpenAiReply[] = [{ content: "She smiled. A testament to love." }, { content: " The", finish: "length" }, { content: " end." }];
  using server = openAiServer(chats, inOrder(replies), replies.length);
  await using h = await bannedRoom(server);
  const room = await cutTurn(h);
  const cut: readonly WordCut[] = [{ phrase: BANNED, reason: "ban" }];

  // The control: the host's own fork copies them.
  const hostFork = await h.root.services.chat.forkChat({ principal: h.owner, chatId: h.chatId });
  expect(await forkedCuts(h, h.owner, hostFork.chat.id)).toStrictEqual(cut);

  // A member forks only once the host has left; the fork makes them its host, who reads every byte of it.
  await h.root.services.chat.selfLeave({ principal: h.owner, chatId: h.chatId });
  const memberFork = await h.root.services.chat.forkChat({ principal: room.member, chatId: h.chatId });
  expect(await forkedCuts(h, room.member, memberFork.chat.id)).toBeNull();
});
