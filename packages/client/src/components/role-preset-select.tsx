// One role's preset picker: the three-state choice a role stores as `RolePresetChoice | null` — the role's own
// defaults, the active chat preset, or a named preset — with its one narrowing and its deleted/foreign-preset
// fallback. The default arm's words belong to the role; the sentinels and the parse belong here, so a future
// `ROLE_PRESET_CHOICE_KINDS` member fails in one place instead of drifting between two screens.

import type { RolePresetChoice } from "@orb/contracts/settings";
import { ROLE_PRESET_CHOICE_KINDS } from "@orb/contracts/settings";
import type { PresetId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { Select } from "@orb/ui/select";
import type { ComponentProps, ReactElement } from "react";

// A preset id is a prefixed TypeID, so neither option value can collide with one.
const DEFAULTS_VALUE = "role-defaults";
const SAME_AS_CHAT_VALUE = ROLE_PRESET_CHOICE_KINDS.sameAsChat;

/** A role's own words for the arm that stores `null`: the loop's defaults for a build, each task's own for Utility. */
interface RolePresetDefaultCopy {
  readonly label: string;
  readonly description: string;
}

/** A preset the picker offers, by the name it is listed under. */
interface RolePresetOption {
  readonly id: PresetId;
  readonly name: string;
}

/** The Select props the two surfaces pass through, borrowed from the primitive so a rename fails here too. */
type SelectFace = ComponentProps<typeof Select<string, false>>;

export interface RolePresetSelectProps {
  readonly choice: RolePresetChoice | null;
  readonly presets: readonly RolePresetOption[];
  readonly defaults: RolePresetDefaultCopy;
  readonly sameAsChat: RolePresetDefaultCopy;
  /** The field's visible label, which the surface names. */
  readonly label?: SelectFace["label"];
  /** The field's accessible name where the surface draws its own visible label as a sibling. */
  readonly "aria-label"?: SelectFace["aria-label"];
  /** The trigger's scale: a form field by default, a hug in a label row. */
  readonly layout?: SelectFace["layout"];
  /** True while the surface's save is in flight. */
  readonly disabled?: SelectFace["disabled"];
  /** The chosen arm as the role stores it: `null` is the role's defaults. */
  readonly onChoose: (choice: RolePresetChoice | null) => void;
}

function selectedValueOf(choice: RolePresetChoice | null, presetIds: readonly PresetId[]): string {
  if (choice === null) {
    return DEFAULTS_VALUE;
  }
  if (choice.kind === ROLE_PRESET_CHOICE_KINDS.sameAsChat) {
    return SAME_AS_CHAT_VALUE;
  }
  // A deleted or foreign preset runs as the role's own defaults on the server, so the picker says so.
  return presetIds.includes(choice.presetId) ? choice.presetId : DEFAULTS_VALUE;
}

function choiceOf(value: string): RolePresetChoice | null {
  if (value === DEFAULTS_VALUE) {
    return null;
  }
  if (value === SAME_AS_CHAT_VALUE) {
    return { kind: ROLE_PRESET_CHOICE_KINDS.sameAsChat };
  }
  // A Select value is UI text: an unknown one reads as the role's defaults rather than throwing in a change handler.
  const presetId = typeIdSchema(ID_PREFIX.preset).safeParse(value);
  return presetId.success ? { kind: ROLE_PRESET_CHOICE_KINDS.preset, presetId: presetId.data } : null;
}

/** The picker both role surfaces compose: one narrowing, one fallback, one stored shape. */
export function RolePresetSelect({
  choice,
  presets,
  defaults,
  sameAsChat,
  label,
  "aria-label": ariaLabel,
  layout,
  disabled,
  onChoose,
}: RolePresetSelectProps): ReactElement {
  const items = [
    { value: DEFAULTS_VALUE, label: defaults.label, description: defaults.description },
    { value: SAME_AS_CHAT_VALUE, label: sameAsChat.label, description: sameAsChat.description },
    ...presets.map((preset) => ({ value: preset.id, label: preset.name })),
  ];
  return (
    <Select
      items={items}
      value={selectedValueOf(
        choice,
        presets.map((preset) => preset.id),
      )}
      onValueChange={(value): void => {
        // A single Select never clears, so `null` is Base UI's clear arm: no stored choice changes.
        if (value === null) {
          return;
        }
        onChoose(choiceOf(value));
      }}
      // Optional props ride as literals: the primitive's optional types refuse an explicit `undefined`, and an unset
      // axis must not overwrite the primitive's default.
      {...(disabled === undefined ? {} : { disabled })}
      {...(label === undefined ? {} : { label })}
      {...(layout === undefined ? {} : { layout })}
      {...(ariaLabel === undefined ? {} : { "aria-label": ariaLabel })}
    />
  );
}
