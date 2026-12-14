// What a `roomFailed` frame says to the person, keyed on the tRPC code the server classified the room's fault as
// (`STREAM_ERROR_CODES`) and on the kind of room that failed. A permanent refusal says so and what to do instead; a
// transient one says to try again. A code with no wording of its own keeps the server's sentence, which the transport
// only lets through as copy written for the reader.

import type { StreamChannel, StreamErrorCode } from "@orb/contracts/stream";

/** What each kind of room is called in a failure notice, so a lost chat and a lost notification feed read differently. */
const ROOM_CHANNEL_NOUN: Record<StreamChannel, string> = {
  user: "your live updates",
  notifications: "your notifications",
  chat: "this chat",
  rpg: "this chat's game sheet",
  automation: "this chat's automation feed",
  workloads: "this job's progress",
};

/** The noun opens a sentence in the not-found and unavailable notices. */
function sentenceCase(noun: string): string {
  return `${noun.charAt(0).toUpperCase()}${noun.slice(1)}`;
}

export function roomForbiddenNotice(channel: StreamChannel): string {
  return `You don't have permission to open ${ROOM_CHANNEL_NOUN[channel]}. Ask whoever owns it for access.`;
}

export function roomNotFoundNotice(channel: StreamChannel): string {
  return `${sentenceCase(ROOM_CHANNEL_NOUN[channel])} doesn't exist, or you can't open it. Go back and pick another.`;
}

export function roomUnavailableNotice(channel: StreamChannel): string {
  return `${sentenceCase(ROOM_CHANNEL_NOUN[channel])} is briefly unavailable. Try again in a moment.`;
}

export function roomRateLimitedNotice(channel: StreamChannel): string {
  return `Too many connections are opening at once, so ${ROOM_CHANNEL_NOUN[channel]} did not load. Wait a moment, then try again.`;
}

export function roomFailureNotice(code: StreamErrorCode, message: string, channel: StreamChannel): string {
  switch (code) {
    case "FORBIDDEN":
      return roomForbiddenNotice(channel);
    case "NOT_FOUND":
      return roomNotFoundNotice(channel);
    case "SERVICE_UNAVAILABLE":
      return roomUnavailableNotice(channel);
    case "TOO_MANY_REQUESTS":
      return roomRateLimitedNotice(channel);
    case "BAD_REQUEST":
    case "CONFLICT":
    case "PRECONDITION_FAILED":
    case "INTERNAL_SERVER_ERROR":
      return message;
    default:
      throw new Error("Unreachable room failure code", { cause: code satisfies never });
  }
}
