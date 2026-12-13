import { keep } from "@orb/contracts/rpg";
import { configOf } from "#src/domain/rpg/substrate/config.ts";
import { other, rulesOf } from "#src/domain/rpg/substrate/ruleset.ts";

export const used = [configOf, keep, rulesOf, other];
