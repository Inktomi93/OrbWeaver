import { tidy } from "./text.ts";

/** Read by the moved parse and by a statement that stays, so it stays and the destination imports it. */
export const shared = (value: string): string => tidy(value);

const helper = (value: string): string => shared(value).trim();

export type Parsed = { readonly text: string };

export function parse(value: string): Parsed {
  return { text: helper(value) };
}

export const stays = shared("x");
