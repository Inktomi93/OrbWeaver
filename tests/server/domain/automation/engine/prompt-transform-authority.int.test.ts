// A transform_draft rule rewrites a room's drafts only while its author hosts that room. Once the author hands the
// room over, is kicked from it or is disabled, the rule leaves every draft as written, and a global the former host
// sets on their own account no longer reaches the room. The positive control in each case is the same rule rewriting
// a draft while its author still hosts.
// @subject packages/server/src/domain/automation/engine/prompt-transforms.ts

import type { Principal } from "@orb/contracts/identity";
import type { Db } from "@orb/db";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
  freshHeldDb,
  seedChatInvite,
  seedCorpusConnections,
} from "@orb/testkit/node/composed";

const SIGNATURE_KEY = "signature";
const SIGNATURE = "the host's mark";
const STEER = "the former host's steer";
const TEMPLATE = `{{draft}} ~{{getglobalvar::${SIGNATURE_KEY}}}`;
// The transform's own read of its author's globals, the last await before its rewrite.
const AUTHOR_GLOBALS_READ = /from "global_variables"/u;

interface SignedRoom extends AsyncDisposable {
  readonly h: ChatRoot;
  readonly member: Principal;
  /** Set `author`'s signature global and enable their rule that signs each of the room's drafts with it. */
  readonly sign: (author: Principal) => Promise<void>;
  /** Hand the room from the owner to the member. */
  readonly handOff: () => Promise<void>;
  /** Send `content` as `principal` and answer the user line the turn stored. */
  readonly send: (principal: Principal, content: string) => Promise<string | undefined>;
}

/** A room the owner hosts with a member who funds their own turns. */
async function signedRoom(db?: Db): Promise<SignedRoom> {
  await using construction = new AsyncDisposableStack();
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "Heard.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  const h = construction.use(await createChatRoot({ providerFetch: provider.execute, memoryEnabled: false, server: db === undefined ? {} : { db } }));
  const { root, owner, chatId } = h;
  const member = await root.principalFor((await root.actor()).id);
  await seedCorpusConnections(root, member);
  const invitation = await seedChatInvite(root, { principal: owner, chatId, input: { invitedHandle: member.handle } });
  await root.services.chat.acceptInvite({ principal: member, inviteId: invitation.inviteId });
  const lifetime = construction.move();
  return {
    h,
    member,
    sign: async (author): Promise<void> => {
      await root.services.automation.setGlobalVariable({ principal: author, key: SIGNATURE_KEY, value: SIGNATURE });
      const rule = await root.services.automation.createRule({
        chatId,
        name: "Signature",
        trigger: { bus: "chat", type: "turnStarted" },
        actions: [{ type: "transform_draft", target: "user_input", template: TEMPLATE }],
        principal: author,
        timeZone: UTC_TIME_ZONE,
      });
      await root.services.automation.setRuleEnabled({ principal: author, ruleId: rule.id, enabled: true });
    },
    handOff: async (): Promise<void> => {
      await root.services.chat.nominateHostHandoff({ principal: owner, chatId, userId: member.userId });
      await root.services.chat.acceptHostHandoff({ principal: member, chatId });
    },
    send: async (principal, content): Promise<string | undefined> => {
      const outcome = await root.services.chat.send({ principal, chatId, content, timeZone: UTC_TIME_ZONE });
      await root.settleBackground();
      return outcome.messages.find((message) => message.role === "user")?.content;
    },
    [Symbol.asyncDispose]: (): Promise<void> => lifetime.disposeAsync(),
  };
}

test("a former host's transform leaves the new host's drafts as written, and their own global steers nothing", async () => {
  await using room = await signedRoom();
  const { root, owner } = room.h;
  await room.sign(owner);
  expect(await room.send(room.member, "First line.")).toBe(`First line. ~${SIGNATURE}`);

  await room.handOff();
  await root.services.automation.setGlobalVariable({ principal: owner, key: SIGNATURE_KEY, value: STEER });

  expect(await room.send(room.member, "Second line.")).toBe("Second line.");
});

test("a kicked author's transform leaves the room's drafts as written", async () => {
  await using room = await signedRoom();
  const { root, owner, chatId } = room.h;
  await room.sign(owner);
  expect(await room.send(room.member, "First line.")).toBe(`First line. ~${SIGNATURE}`);

  await room.handOff();
  await root.services.chat.kick({ principal: room.member, chatId, userId: owner.userId });
  await root.services.automation.setGlobalVariable({ principal: owner, key: SIGNATURE_KEY, value: STEER });

  expect(await room.send(room.member, "Second line.")).toBe("Second line.");
});

// A disabled host's room refuses every new turn before any transform runs, so the window is a turn already past that
// gate: the host is disabled while the transform reads their globals.
test("a host disabled while their transform reads its env leaves the draft as written", async () => {
  using held = await freshHeldDb();
  await using room = await signedRoom(held.db);
  const { root, owner } = room.h;
  await room.handOff();
  await room.sign(room.member);
  expect(await room.send(owner, "First line.")).toBe(`First line. ~${SIGNATURE}`);

  const read = held.hold(AUTHOR_GLOBALS_READ);
  const sending = room.send(owner, "Second line.");
  try {
    await read.reached;
    await root.services.admin.setEnabled({ principal: owner, userId: room.member.userId, enabled: false });
  } finally {
    read.release();
  }
  expect(await sending).toBe("Second line.");
});
