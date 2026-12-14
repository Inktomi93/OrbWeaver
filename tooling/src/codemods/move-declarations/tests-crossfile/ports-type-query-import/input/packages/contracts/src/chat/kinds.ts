import { CHAT_KINDS } from "./list.ts";

export type ChatKind = (typeof CHAT_KINDS)[number];

export const firstKind = CHAT_KINDS[0];
