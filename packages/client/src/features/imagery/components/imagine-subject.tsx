// The /imagine portrait modes' subject: which seated character the picture is of, and whether that character's avatar
// conditions it. A member reaches the host's characters, and any portrait, only while the host's member-pictures
// switch is on; the server refuses otherwise, so with the switch off a member sees the reason and no picker.

import type { CharacterId } from "@orb/kit/ids";
import { Checkbox } from "@orb/ui/checkbox";
import { Field } from "@orb/ui/field";
import { Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import { Toggle } from "@orb/ui/toggle";
import { ToggleGroup } from "@orb/ui/toggle-group";
import type { ReactElement } from "react";
import { useId } from "react";
import { IMAGINE_SUBJECT_NAME, IMAGINE_SUBJECTS_WITHHELD_TEXT, imagineAvatarReferenceName } from "../lib/imagine-names.ts";

/** One seated character the picture can be of. */
export interface ImagineSubject {
  readonly characterId: CharacterId;
  readonly displayName: string;
  readonly hasAvatar: boolean;
}

export interface ImagineSubjectPickerProps {
  readonly busy: boolean;
  readonly subjects: readonly ImagineSubject[];
  /** A member in a room whose host keeps its characters to itself. */
  readonly withheld: boolean;
  readonly subject: CharacterId | undefined;
  readonly onSubject: (subject: CharacterId | undefined) => void;
  readonly useAvatar: boolean;
  readonly onUseAvatar: (useAvatar: boolean) => void;
}

export function ImagineSubjectPicker({ busy, subjects, withheld, subject, onSubject, useAvatar, onUseAvatar }: ImagineSubjectPickerProps): ReactElement | null {
  const labelId = useId();
  if (withheld) {
    return (
      <Text cap="prose" data-slot="imagine-subjects-withheld" voice="gloss">
        {IMAGINE_SUBJECTS_WITHHELD_TEXT}
      </Text>
    );
  }
  if (subjects.length === 0) {
    return null;
  }
  const picked = subjects.find((candidate) => candidate.characterId === subject);
  return (
    <Stack gap="field">
      <Text as="span" id={labelId} voice="label">
        {IMAGINE_SUBJECT_NAME}
      </Text>
      {/* Pressing the picked character again clears the choice, and the server keeps the room's own default. */}
      <ToggleGroup
        aria-labelledby={labelId}
        disabled={busy}
        onValueChange={(next): void => onSubject(subjects.find((candidate) => candidate.characterId === next[0])?.characterId)}
        value={picked === undefined ? [] : [picked.characterId]}
      >
        {subjects.map((candidate) => (
          <Toggle variant="outline" key={candidate.characterId} size="sm" value={candidate.characterId} wrap={true}>
            {candidate.displayName}
          </Toggle>
        ))}
      </ToggleGroup>
      {picked?.hasAvatar === true ? (
        <Field label={imagineAvatarReferenceName(picked.displayName)} orientation="inline">
          <Checkbox checked={useAvatar} disabled={busy} onCheckedChange={onUseAvatar} />
        </Field>
      ) : null}
    </Stack>
  );
}
