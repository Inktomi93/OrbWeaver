import { configOf, keep, rulesOf } from "@orb/contracts/rpg";
import { other } from "#src/domain/rpg/substrate/ruleset.ts";

export const used = [configOf, keep, rulesOf, other];
