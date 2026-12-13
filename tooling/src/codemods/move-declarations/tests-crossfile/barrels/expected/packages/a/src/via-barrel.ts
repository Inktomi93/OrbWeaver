import { kept } from "./index.ts";
import { parseReply } from "./reply.ts";

export const viaBarrel = parseReply(String(kept));
