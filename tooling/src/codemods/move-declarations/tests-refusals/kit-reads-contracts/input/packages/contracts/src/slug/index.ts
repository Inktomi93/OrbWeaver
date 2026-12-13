import { SLUG_JOINER } from "./words.ts";

export const slugOf = (value: string): string => value.split(" ").join(SLUG_JOINER);
