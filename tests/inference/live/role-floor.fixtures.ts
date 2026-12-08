// What the role-floor live suites share: one shared-run history, a fetch that records each chat request's body as the
// wire carried it, and a reader for the text a message carries in any wire's spelling. The history is the shape two
// players back to back make: two adjacent user rows from different speakers, a note a preset injected one row above
// the end (depth 1), and the user's turn after it.
import { inlineSpeaker } from "@orb/contracts/inference";
import type { ChatHistoryMessage } from "@orb/inference";
import { isPlainObject } from "@orb/kit/guards";

export const ALICE = "Alice";
export const BOB = "Bob";
export const KNOCK = "We knock twice.";
export const WAVE = "I wave the lantern.";
export const NOTE = "Narrator note: the lantern flickers.";
export const WAIT = "We wait.";

const text = (value: string): { readonly type: "text"; readonly text: string }[] => [{ type: "text", text: value }];

/** Two speakers' adjacent user rows, a preset's system note at depth 1, and the user's turn. */
export function sharedRunHistory(): readonly ChatHistoryMessage[] {
  return [
    { role: "user", name: ALICE, content: text(KNOCK) },
    { role: "user", name: BOB, content: text(WAVE) },
    { role: "system", content: NOTE },
    { role: "user", name: ALICE, content: text(WAIT) },
  ];
}

/** The text each row of {@link sharedRunHistory} carries on a level that folds the note and inlines each speaker. */
export function foldedRunTexts(): readonly string[] {
  return [inlineSpeaker(ALICE, KNOCK), inlineSpeaker(BOB, WAVE), NOTE, inlineSpeaker(ALICE, WAIT)];
}

/** One request a live server received: its path and its JSON body, never its headers (they carry the key). */
export interface SentRequest {
  readonly path: string;
  readonly body: Record<string, unknown>;
}

/** A `fetch` that forwards to the network and records each POST's path and parsed body, for the live suites that read
 *  what the wire carried. A body that is not a JSON object is not a chat request and is not recorded. */
export function recordingFetch(sent: SentRequest[]): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "POST") {
      const parsed: unknown = JSON.parse(await request.clone().text());
      if (isPlainObject(parsed)) {
        sent.push({ path: new URL(request.url).pathname, body: parsed });
      }
    }
    return await fetch(request);
  };
}

/** A message's role and the text of each part it carries, whichever spelling the wire used: an `OpenAI` or Messages
 *  `content` that is a string or an array of parts, or a Gemini `parts` array. */
export interface WireMessage {
  readonly role: unknown;
  readonly texts: readonly string[];
  /** Whether the message's content was an array of parts (true) or one string (false). */
  readonly asParts: boolean;
}

function textOf(part: unknown): string {
  return isPlainObject(part) && typeof part["text"] === "string" ? part["text"] : "";
}

function textsOfContent(content: unknown): readonly string[] {
  if (typeof content === "string") {
    return [content];
  }
  return Array.isArray(content) ? content.map(textOf) : [];
}

/** The messages of `body` under `key` (`messages` or `contents`), each as its role and its parts' text. */
export function wireMessages(body: Record<string, unknown>, key: "messages" | "contents"): readonly WireMessage[] {
  const rows = body[key];
  return (Array.isArray(rows) ? rows.filter(isPlainObject) : []).map((row) => {
    const content = row["content"] ?? row["parts"];
    return { role: row["role"], texts: textsOfContent(content), asParts: Array.isArray(content) };
  });
}
