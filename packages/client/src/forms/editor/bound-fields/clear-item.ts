// The one home of a select's "clear to default" item: its value, never stored (picking it writes the field's absence),
// so a select built by hand and `SelectField` offer the same item.

import type { SelectOption } from "@orb/ui/select";

export const CLEAR_VALUE = "__unset";

export function clearItem(label: string): SelectOption {
  return { value: CLEAR_VALUE, label };
}
