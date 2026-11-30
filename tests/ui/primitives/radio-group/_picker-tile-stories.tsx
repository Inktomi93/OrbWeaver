import { CtIsolation } from "@orb/testkit/browser";
import { COZY_PIXEL_ART } from "@orb/ui/cozy-pixel";
import { Container } from "@orb/ui/layout";
import { RadioGroupPicker, RadioGroupPickerItem } from "@orb/ui/radio-group";
import { Sprite } from "@orb/ui/sprite";
import type { ReactElement } from "react";
import { useId, useState } from "react";

/** A tile picker over `labels`, named `name`, the first tile picked. */
export function PickerTileStory({ width, name, labels }: { readonly width: number; readonly name: string; readonly labels: readonly string[] }): ReactElement {
  const id = useId();
  const [value, setValue] = useState(labels[0] ?? "");
  return (
    <CtIsolation subject="RadioGroupPicker" isolates="The tile density: a dense grid of small pictures named by a word">
      <Container style={{ inlineSize: width }}>
        <RadioGroupPicker aria-label={name} density="tile" value={value} onValueChange={(next): void => setValue(String(next))}>
          {labels.map((label, index) => (
            <RadioGroupPickerItem
              key={label}
              value={label}
              label={label}
              shape="square"
              idPrefix={`${id}-${String(index)}`}
              art={<Sprite pack={COZY_PIXEL_ART.emoteHappy} pose="play" label={null} size="pixel" frame={0} />}
            />
          ))}
        </RadioGroupPicker>
      </Container>
    </CtIsolation>
  );
}
