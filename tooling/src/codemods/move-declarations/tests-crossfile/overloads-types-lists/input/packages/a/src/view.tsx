import type { Reply } from "./engine.ts";
import { other, parse } from "./engine.ts";

export const View = (props: { readonly reply: Reply }): string => `${props.reply.text}${parse(other).text}`;
