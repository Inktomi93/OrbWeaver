import { kept, parseReply } from "./engine.ts";

export const read = (value: string): string => `${parseReply(value)}${String(kept)}`;
