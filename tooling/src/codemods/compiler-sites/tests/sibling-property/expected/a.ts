import { f, g } from "./calls.ts";
import { ownFunderOf } from "@orb/contracts/identity";

export const a = f({ signal, principal: owner, name: "x", funder: ownFunderOf(owner) });
export const b = f({ principal, name: "y", funder: ownFunderOf(principal) });
export const c = g({ caller: room.host, mode: "free", funder: ownFunderOf(room.host) });
export const d = f({ ...params, name: "z" });
export const e = f({ "principal": owner, name: "w" });
