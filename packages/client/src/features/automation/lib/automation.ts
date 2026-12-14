import type { AutomationActionType } from "@orb/contracts/automation";
import type { RoutableTask } from "@orb/contracts/inference";

/** WHICH ROUTABLE TASK an arm spends through the RULE'S OWN binding: compose passes the rule as the binding actor
 *  on exactly these arms' resolves (`entry/compose/automation-plugin.ts`), so a connection the author bound to the
 *  rule is used before their own role binding. `run_analysis` is `chat` because its confirmed turn suggestion rides
 *  the same turn seam. `null` ⇒ the arm spends nothing through a rule binding. A rule's connection editor offers
 *  exactly these tasks. Bracketed keys for the reason {@link AUTOMATION_ARM_SCOPE} states. */
export const AUTOMATION_ARM_BINDING_TASK: Record<AutomationActionType, RoutableTask | null> = {
  ["set_variable"]: null,
  ["transform_draft"]: null,
  ["insert_world_info_entry"]: null,
  ["surface_quick_reply"]: null,
  ["post_notification"]: null,
  ["trigger_turn"]: "chat",
  ["generate_image"]: "generateImage",
  ["set_chat_background"]: null,
  ["run_analysis"]: "chat",
  ["run_tool"]: null,
};
