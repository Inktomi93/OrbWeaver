import type { AutomationAction, AutomationActions, BuddyFireRoom, BuddyFireView, SuggestibleAction } from "@orb/contracts/automation";
import {
  AUTOMATION_ACTION_ARMS_MAX,
  AUTOMATION_ACTION_ARMS_MIN,
  automationActionSchema,
  automationActionViewSchema,
  fireViewSchema,
} from "@orb/contracts/automation";
import { visibleRoomRefSchema } from "@orb/contracts/chat";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";

/** The `automation.listFires` fire-log page CEILING, enforced at the transport trust boundary (the
 *  `CHARACTER_LIST_MAX_LIMIT` precedent) — the host-only debug surface is a growing per-rule catalog, so an
 *  over-bound ask is a BAD_REQUEST rather than an unbounded log fetch. */
export const AUTOMATION_FIRES_LIST_MAX_LIMIT = 200;

/** The distinct keys one chat turn's `{{setglobalvar}}` writes may store; card text is untrusted, so a later key is dropped. */
export const GLOBAL_VARIABLE_TURN_WRITES_MAX = 16;
/** A chat turn's `{{setglobalvar}}` creates no new key once its owner holds this many; it may still update a held key. */
export const GLOBAL_VARIABLE_MACRO_KEYS_MAX = 256;

/** Whether an authored arm asked to be CONFIRMED rather than run. The runtime half of the type above (the
 *  field is unspellable on the other four arms, so the `in` test IS the narrowing). */
export function isConfirmFirstArm(action: AutomationAction): action is SuggestibleAction {
  return "confirmFirst" in action && action.confirmFirst;
}

export const automationActionsSchema = z
  .array(automationActionSchema)
  .min(AUTOMATION_ACTION_ARMS_MIN)
  .max(AUTOMATION_ACTION_ARMS_MAX)
  .transform((actions): AutomationActions => actions) satisfies z.ZodType<AutomationActions>;

/** The rendered ask's cap. A card is one line of host-facing prose, not a preview pane. */
export const AUTOMATION_SUGGESTION_SUMMARY_MAX = 200;

/** The room a fire's rule watches: its own (with chat's naming inputs), every chat, or one the owner has left. */
const buddyFireRoomSchema = z.discriminatedUnion("scope", [
  z.strictObject({ scope: z.literal("room"), room: visibleRoomRefSchema }),
  z.strictObject({ scope: z.literal("everyChat") }),
  z.strictObject({ scope: z.literal("left"), chatId: typeIdSchema(ID_PREFIX.chat) }),
]) satisfies z.ZodType<BuddyFireRoom>;

/** The familiar-rule fire row: the fire, its rule's name, the choices that rule stores, and the room it watches. */
export const buddyFireViewSchema = z.strictObject({
  ...fireViewSchema.shape,
  ruleName: z.string(),
  actions: z.array(automationActionViewSchema).readonly(),
  actionsCorrupt: z.boolean(),
  room: buddyFireRoomSchema,
}) satisfies z.ZodType<BuddyFireView>;
