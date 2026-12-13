import type { RpgCheckpointTrigger, RpgGameMode, RpgGameStatus } from "@orb/contracts/rpg";
import { RPG_CHECKPOINT_TRIGGERS, RPG_GAME_MODES, RPG_GAME_STATUSES } from "@orb/contracts/rpg";
import { z } from "zod";

export const rpgGameModeSchema = z.enum(RPG_GAME_MODES) satisfies z.ZodType<RpgGameMode>;

export const rpgGameStatusSchema = z.enum(RPG_GAME_STATUSES) satisfies z.ZodType<RpgGameStatus>;

export const rpgCheckpointTriggerSchema = z.enum(RPG_CHECKPOINT_TRIGGERS) satisfies z.ZodType<RpgCheckpointTrigger>;
