import type { BulkAxesResult, BulkResult, RegexAttachScope } from "@orb/contracts/regex";
import { behaviorCoheres, regexPassListSchema, regexTargetListSchema } from "@orb/contracts/regex";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";

export const regexAttachScopeSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("global") }),
  z.strictObject({ kind: z.literal("character"), characterId: typeIdSchema(ID_PREFIX.character) }),
  z.strictObject({ kind: z.literal("preset"), presetId: typeIdSchema(ID_PREFIX.preset) }),
  z.strictObject({ kind: z.literal("chat"), chatId: typeIdSchema(ID_PREFIX.chat) }),
]) satisfies z.ZodType<RegexAttachScope>;

export const bulkResultSchema = z.strictObject({ affected: z.number() }) satisfies z.ZodType<BulkResult>;

/** How many scripts one request may name: far above any real selection or preset, low enough to bound the statement a
 *  single request can build. */
const REGEX_SCRIPT_IDS_MAX = 500;

/** The script ids one request names: a bulk gesture, or the scripts a preset delete takes with it. */
export const regexScriptIdsInputSchema = z.array(typeIdSchema(ID_PREFIX.regexScript)).max(REGEX_SCRIPT_IDS_MAX);

/** Both axes a bulk gesture sets on every listed script, paired as a write pairs them. */
export const regexAxesWriteSchema = z.strictObject({ targets: regexTargetListSchema, passes: regexPassListSchema }).superRefine(behaviorCoheres);

export const bulkAxesResultSchema = z.strictObject({
  affected: z.number(),
  cleared: z.array(typeIdSchema(ID_PREFIX.regexScript)).readonly(),
}) satisfies z.ZodType<BulkAxesResult>;

/** A portable regex script file that does not parse. */
export const REGEX_SCRIPT_UNPARSEABLE_OP_CODE = "regex_script_unparseable" as const;

/** A script patch whose merged script breaks a pairing rule (a save pass beside an ephemeral one, a ceiling shallower
 *  than its floor). */
export const REGEX_SCRIPT_INCOHERENT_OP_CODE = "regex_script_incoherent";
