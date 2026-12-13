import type { HandDoorResult, PopulateResult, PromoteActorResult, ResyncResult, RollDiceResult } from "@orb/contracts/rpg";
import { RPG_POPULATE_PARTS } from "@orb/contracts/rpg";
import { z } from "zod";

const handDoorRefusalSchema = z.strictObject({ ok: z.literal(false), reason: z.string() });
export const handDoorResultSchema = z.discriminatedUnion("ok", [
  z.strictObject({ ok: z.literal(true) }),
  handDoorRefusalSchema,
]) satisfies z.ZodType<HandDoorResult>;
export const resyncResultSchema = z.discriminatedUnion("ok", [
  z.strictObject({ ok: z.literal(true), rebuilt: z.boolean() }),
  handDoorRefusalSchema,
]) satisfies z.ZodType<ResyncResult>;
export const populateResultSchema = z.discriminatedUnion("ok", [
  z.strictObject({ ok: z.literal(true), populated: z.boolean(), dropped: z.array(z.enum(RPG_POPULATE_PARTS)).readonly() }),
  handDoorRefusalSchema,
]) satisfies z.ZodType<PopulateResult>;
export const promoteActorResultSchema = z.discriminatedUnion("ok", [
  z.strictObject({ ok: z.literal(true) }),
  handDoorRefusalSchema,
]) satisfies z.ZodType<PromoteActorResult>;
export const rollDiceResultSchema = z.strictObject({
  rolls: z.array(z.number()).readonly(),
  stamp: z.string(),
}) satisfies z.ZodType<RollDiceResult>;
