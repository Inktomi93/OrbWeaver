import { ROWS } from "./rows.ts";

const DEFAULT_ROW = ROWS.find((row) => row.id === "a");
if (DEFAULT_ROW === undefined) {
  throw new Error("the default row is missing");
}

export const defaultName = (): string => DEFAULT_ROW.id;

export const stays = 1;
