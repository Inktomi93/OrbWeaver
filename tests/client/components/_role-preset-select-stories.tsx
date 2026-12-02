// The role-preset composite alone, over a fake choice and a fake preset list: no feature surface is mounted, so
// the components tier can prove the three-state narrowing and the deleted-preset fallback the composite owns.
// The chosen arm is printed as the surface would receive it, so a pick's stored shape is observable.
import type { RolePresetSelectProps } from "@orb/client/components";
import { RolePresetSelect } from "@orb/client/components";
import { CtClientProviders } from "@orb/testkit/browser";
import { Container } from "@orb/ui/layout";
import type { ReactElement } from "react";
import { useState } from "react";
import { ROLE_PRESET_PICKER_STORY } from "./_role-preset-select-labels.ts";

export function RolePresetPickerStory({
  initialChoice,
  presets,
}: {
  readonly initialChoice: RolePresetSelectProps["choice"];
  readonly presets: RolePresetSelectProps["presets"];
}): ReactElement {
  const [choice, setChoice] = useState(initialChoice);
  const [chosen, setChosen] = useState("none");
  return (
    <CtClientProviders>
      <Container>
        <RolePresetSelect
          choice={choice}
          defaults={ROLE_PRESET_PICKER_STORY.defaults}
          label={ROLE_PRESET_PICKER_STORY.label}
          onChoose={(next): void => {
            setChoice(next);
            setChosen(next === null ? "null" : JSON.stringify(next));
          }}
          presets={presets}
          sameAsChat={ROLE_PRESET_PICKER_STORY.sameAsChat}
        />
        <output data-testid={ROLE_PRESET_PICKER_STORY.chosenSlot}>{chosen}</output>
      </Container>
    </CtClientProviders>
  );
}
