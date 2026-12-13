import type { Reply } from "./reply.ts";
import { other } from "./engine.ts";
import { parse } from "./reply.ts";

export const View = (props: { readonly reply: Reply }): string => `${props.reply.text}${parse(other).text}`;
