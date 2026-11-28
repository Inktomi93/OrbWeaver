// The pure per-injection-row model — the wire<->flat mapping for the Injections tab's autosave rows, zero
// react/forms/ui imports (node-lane-testable; kept out of the TSX component so it stays DOM-free). Each
// persisted injection is edited in place by its OWN boundary instance (one per row, keyed by the injection
// id), autosaving each change back through `chat.setChatInjection` (upsert with the row's id).
//
// ALL-STRINGS-plus-number projection: position/role are the wire unions but the bound `SelectField` is
// string-valued by design (§ bound-fields), so the form works in `string` and the save seam casts back at
// the boundary; `depth` is `number | null` (the bound `NumberField`'s controlled shape — null = empty →
// coerced to 0 on save). `order` (priority-within-depth) is `number | null` the same way, but empty means the injection states none, so
// it is left off the save rather than coerced; an edit therefore keeps the order the row was imported or saved with.

import type { ChatInjection } from "@orb/contracts/chat";
import type { MessageRole } from "@orb/kit/message-role";

/** The row form's edit shape (see the header — position/role as strings, depth as the NumberField's
 *  `number | null`). */
export interface InjectionFormValues {
  readonly position: string;
  readonly role: MessageRole;
  readonly depth: number | null;
  readonly content: string;
  readonly order: number | null;
}

export const DEFAULT_INJECTION_FORM: InjectionFormValues = {
  position: "in_chat",
  role: "system",
  depth: 0,
  content: "",
  order: null,
};

/** An injection's editable fields → the row form's edit shape. Accepts either a persisted `ChatInjection`
 *  OR a draft `ChatInjectionInput` — only the source-agnostic subset (`id` is server-owned). */
export function toInjectionForm(injection: Pick<ChatInjection, "position" | "role" | "depth" | "content" | "order">): InjectionFormValues {
  return {
    position: injection.position,
    role: injection.role,
    depth: injection.depth,
    content: injection.content,
    order: injection.order ?? null,
  };
}

/** The row form's edit shape → the injection's editable fields (position/role cast back from the bound
 *  `SelectField`'s string; empty `depth` → 0). The save target for BOTH the committed `setChatInjection`
 *  (spread + the row id) and the draft array (a valid `ChatInjectionInput` on its own). */
export function fromInjectionForm(values: InjectionFormValues): Pick<ChatInjection, "position" | "role" | "depth" | "content" | "order"> {
  return {
    position: values.position as ChatInjection["position"],
    role: values.role,
    depth: values.depth ?? 0,
    content: values.content,
    ...(values.order === null ? {} : { order: values.order }),
  };
}
