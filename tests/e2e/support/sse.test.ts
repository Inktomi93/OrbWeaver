// tests/e2e/support/sse — the chat-room SSE collector's VERDICT, proven against a scripted loopback server.
// Node-lane (vitest) for the same reason target-guard.test.ts is: the arms that matter must be
// provable without booting a stack or a model.
//
// The defect being pinned: the collector returned a bare array whether `until` was satisfied, the timer
// fired, or the server closed the stream, and it discarded every unreadable frame silently.
// An absence assertion over that array (`not.toContain(<the hidden truth>)`) then passed on a stream that
// delivered nothing at all. Every arm below carries its positive twin: the satisfied case proves the scripted
// server delivers, so the timed-out and ended verdicts cannot be a server that never worked.
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { createServer } from "node:http";
import type { ChatId, SocketId } from "@orb/kit/ids";
import { brandedId, ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { afterEach, describe } from "vitest";
import type { StreamValue } from "./sse.ts";
import { collectChatRoomFrames, deliveredText, readStreamEvent, requireSatisfied } from "./sse.ts";

const IDS = createSeededIds();
const CHAT = IDS.typeId(ID_PREFIX.chat);
const OTHER_CHAT = IDS.typeId(ID_PREFIX.chat);
const socket = (): SocketId => brandedId("SocketId").parse(IDS.uuid());
/** Long enough that the satisfied arm never races it, short enough that the timed-out arm stays cheap. */
const SHORT_TIMEOUT_MS = 300;
const SATISFIED_TIMEOUT_MS = 10_000;

/** One SSE frame on the wire: the `data:` JSON line, then the per-socket ordinal, then the blank line. */
function frame(data: string, ordinal: number): string {
  return `data: ${data}\nid: ${String(ordinal)}\n\n`;
}

const roomFrame = (seq: number, type: string, chatId: ChatId = CHAT): string => JSON.stringify({ channel: "chat", chatId, seq, event: { type } });

/** How the scripted `stream.connect` behaves after writing its frames. */
type Tail = "hold" | "end";

let server: Server | null = null;

afterEach(async () => {
  const running = server;
  server = null;
  if (running !== null) {
    running.closeAllConnections();
    await new Promise<void>((resolve) => running.close(() => resolve()));
  }
});

/** Boot a loopback server that accepts the attach, then serves `frames` on the connect and either holds the
 *  socket open (the `until`-never-satisfied shape) or ends it (the server-closed shape). */
async function scriptedRoom(frames: readonly string[], tail: Tail): Promise<string> {
  const handler = (req: IncomingMessage, res: ServerResponse): void => {
    if (req.url?.startsWith("/api/trpc/stream.attach") === true) {
      res.writeHead(200, { "content-type": "application/json" }).end("[]");
      return;
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(`event: connected\n${frame("{}", 0)}`);
    frames.forEach((data, index) => {
      res.write(frame(data, index + 1));
    });
    if (tail === "end") {
      res.end();
    }
  };
  server = createServer(handler);
  const listening = server;
  await new Promise<void>((resolve) => listening.listen(0, "127.0.0.1", () => resolve()));
  const address = listening.address();
  if (address === null || typeof address === "string") {
    throw new Error(`scripted SSE server has no TCP address: ${String(address)}`);
  }
  return `http://127.0.0.1:${String(address.port)}`;
}

describe("collectChatRoomFrames verdict", () => {
  test("SATISFIED — the predicate held: outcome satisfied, the room's values delivered, other rooms and control frames skipped", async () => {
    const baseUrl = await scriptedRoom(
      [roomFrame(1, "noise", OTHER_CHAT), JSON.stringify({ channel: "control", kind: "attached" }), roomFrame(2, "messageCommitted")],
      "hold",
    );
    const collection = await collectChatRoomFrames({
      socketId: socket(),
      baseUrl,
      headers: {},
      chatId: CHAT,
      until: (values) => values.length > 0,
      timeoutMs: SATISFIED_TIMEOUT_MS,
    });
    expect(collection.outcome).toBe("satisfied");
    expect(collection.values).toEqual([JSON.parse(roomFrame(2, "messageCommitted"))]);
    expect(collection.malformedFrames).toBe(0);
    expect(requireSatisfied(collection, "planted satisfied")).toBe(collection.values);
  });

  test("TIMED OUT — a stream that never satisfies `until` is a timed-out verdict, never an empty success", async () => {
    const baseUrl = await scriptedRoom([roomFrame(1, "noise", OTHER_CHAT)], "hold");
    const collection = await collectChatRoomFrames({
      socketId: socket(),
      baseUrl,
      headers: {},
      chatId: CHAT,
      until: (values) => values.length > 0,
      timeoutMs: SHORT_TIMEOUT_MS,
    });
    expect(collection.outcome).toBe("timed-out");
    expect(collection.values).toEqual([]);
    expect(() => requireSatisfied(collection, "member live")).toThrow(/member live.*timed-out/u);
  });

  test("STREAM ENDED — the server closing before `until` held is its own verdict, not satisfaction", async () => {
    const baseUrl = await scriptedRoom([roomFrame(1, "delta")], "end");
    const collection = await collectChatRoomFrames({
      socketId: socket(),
      baseUrl,
      headers: {},
      chatId: CHAT,
      until: (values) => values.length >= 2,
      timeoutMs: SATISFIED_TIMEOUT_MS,
    });
    expect(collection.outcome).toBe("stream-ended");
    expect(collection.values).toHaveLength(1);
    expect(() => requireSatisfied(collection, "host replay")).toThrow(/host replay.*stream-ended/u);
  });

  test("MALFORMED — unreadable frames are COUNTED, and a satisfied collection carrying any still refuses", async () => {
    const baseUrl = await scriptedRoom(
      [
        "{not json",
        JSON.stringify({ channel: "chat", chatId: CHAT, event: { type: "seq-missing" } }),
        JSON.stringify({ channel: "chat", chatId: CHAT, seq: 3 }),
        roomFrame(4, "messageCommitted"),
      ],
      "hold",
    );
    const collection = await collectChatRoomFrames({
      socketId: socket(),
      baseUrl,
      headers: {},
      chatId: CHAT,
      until: (values) => values.length > 0,
      timeoutMs: SATISFIED_TIMEOUT_MS,
    });
    expect(collection.outcome).toBe("satisfied");
    expect(collection.values).toEqual([JSON.parse(roomFrame(4, "messageCommitted"))]);
    expect(collection.malformedFrames).toBe(3);
    expect(() => requireSatisfied(collection, "member replay")).toThrow(/member replay.*3 malformed/u);
  });

  test("raw frame and event extras survive collection without schema stripping", async () => {
    const observed = {
      channel: "chat",
      chatId: CHAT,
      seq: 1,
      unexpectedOuterField: "outer-hidden-marker",
      event: { type: "sparse-event", unexpectedEventField: { text: "event-hidden-marker" } },
    };
    const baseUrl = await scriptedRoom([JSON.stringify(observed)], "hold");
    const collection = await collectChatRoomFrames({
      socketId: socket(),
      baseUrl,
      headers: {},
      chatId: CHAT,
      until: (values) => values.length > 0,
      timeoutMs: SATISFIED_TIMEOUT_MS,
    });
    const delivered = requireSatisfied(collection, "raw extras");
    expect(delivered).toEqual([observed]);
    expect(JSON.stringify(delivered)).toContain("outer-hidden-marker");
    expect(JSON.stringify(delivered)).toContain("event-hidden-marker");
    const first = delivered[0];
    if (first === undefined) {
      throw new Error("the satisfied raw-frame collection delivered no value");
    }
    expect(readStreamEvent(first)["type"]).toBe("sparse-event");
  });

  test("an unreadable observed event type refuses instead of becoming a clean absence before a positive commit", async () => {
    const baseUrl = await scriptedRoom(
      [JSON.stringify({ channel: "chat", chatId: CHAT, seq: 1, event: { type: 7 } }), roomFrame(2, "messageCommitted")],
      "hold",
    );
    await expect(
      collectChatRoomFrames({
        socketId: socket(),
        baseUrl,
        headers: {},
        chatId: CHAT,
        until: (values) => values.some((value) => readStreamEvent(value)["type"] === "messageCommitted"),
        timeoutMs: SATISFIED_TIMEOUT_MS,
      }),
    ).rejects.toThrow(/chat SSE event.*type.*not a string/u);
  });
});

describe("deliveredText", () => {
  const delta = (seq: number, kind: string, text: string): StreamValue => ({ seq, event: { type: "delta", delta: { kind, text } } });
  const committed = { seq: 9, event: { type: "messageCommitted", view: { content: "He spits into the dust." } } };

  test("a committed frame alone delivers no text, so a missing resumed delta cannot hide behind it", () => {
    expect(deliveredText([committed])).toBe("");
  });

  test("coalesced and split deltas read the same, and reasoning is not delivered prose", () => {
    const split = [delta(1, "text", "He spits "), delta(2, "reasoning", "hidden thought"), delta(3, "text", "into the dust."), committed];
    expect(deliveredText(split)).toBe("He spits into the dust.");
    expect(deliveredText([delta(1, "text", "He spits into the dust."), committed])).toBe("He spits into the dust.");
  });
});
