import type { AutomationActionType } from "@orb/contracts/automation";
import { armLabel } from "@orb/contracts/automation";

/** An arm as a title, in sentence case: an action card's heading and its reorder name. */
export function armTitle(type: AutomationActionType): string {
  const label = armLabel(type);
  return `${label.charAt(0).toUpperCase()}${label.slice(1)}`;
}
