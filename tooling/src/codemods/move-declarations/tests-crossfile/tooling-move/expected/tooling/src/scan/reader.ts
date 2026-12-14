import { kept } from "./engine.ts";
import { parseReply } from "../reply/reply.ts";

export const read = (value: string): string => `${parseReply(value)}${String(kept)}`;
