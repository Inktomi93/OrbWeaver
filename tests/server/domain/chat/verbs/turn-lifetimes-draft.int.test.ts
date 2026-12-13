// @subject packages/server/src/domain/chat/verbs/turn.ts

import { expect, test } from "@orb/testkit/node";
import { readRoomCanon } from "@orb/testkit/node/composed";
import { registerCancellationRoom } from "./turn-cancellation-physical.ts";

const withPeer = registerCancellationRoom();

test("a draft consumer's return closes its actual native request without leaving generation or canon behind", async () => {
  await withPeer("stream", async ({ h, peer, events, start }) => {
    const iter = h.root.services.chat.impersonateStream({ signal: new AbortController().signal, principal: h.owner, chatId: h.chatId })[Symbol.asyncIterator]();
    const finish = iter.return?.bind(iter);
    if (finish === undefined) {
      throw new Error("the actual draft subscription has no consumer finalizer");
    }
    try {
      const first = await iter.next();
      expect(first.done).toBe(false);
      expect(first.value).toMatchObject({ delta: "first" });
      expect(peer.stopped()).toBe(false);
      await finish(undefined);
      await expect.poll(peer.stopped).toBe(true);
      await peer.disconnected;
      expect(peer.stopped()).toBe(true);
      expect(peer.destroyed()).toBe(true);
      expect(peer.writeLate()).toBe(false);
      expect(peer.requests).toHaveLength(1);
      await expect(h.root.services.chat.abort({ principal: h.owner, chatId: h.chatId })).resolves.toBeUndefined();
      expect(await readRoomCanon(h.root, h.owner, h.chatId)).toEqual([]);
      // A draft fans no chat event at all.
      expect(events).toEqual([]);
      // The control: a turn in the same room fans its events through this recorder.
      const pending = start();
      await expect.poll(() => events.map(({ type }) => type)).toContain("delta");
      await h.root.services.chat.abort({ principal: h.owner, chatId: h.chatId });
      expect(await pending).toMatchObject({ aborted: true, abortReason: "user" });
      expect(events.map(({ type }) => type)).toContain("turnAborted");
    } finally {
      await finish(undefined);
      await h.root.services.chat.abort({ principal: h.owner, chatId: h.chatId });
      peer.closeConnections();
      if (peer.requests.length > 0) {
        await peer.disconnected;
      }
    }
  });
});
