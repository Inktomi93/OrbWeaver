import { tidy } from "../text/text.ts";

// The helper only the parse reads.
const trimmed = (value: string): string => tidy(value).trim();

/** Parses a reply. */
export function parseReply(value: string): string {
  return trimmed(value);
}

export const kept = 1;
