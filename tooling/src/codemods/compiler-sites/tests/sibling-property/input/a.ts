import { f, g } from "./calls.ts";

export const a = f({ signal, principal: owner, name: "x" });
export const b = f({ principal, name: "y" });
export const c = g({ caller: room.host, mode: "free" });
export const d = f({ ...params, name: "z" });
export const e = f({ "principal": owner, name: "w" });
