import { kept } from "./engine.ts";
import { parseReply } from "./reply.ts";

export const read = (value: string): string => `${parseReply(value)}${String(kept)}`;
