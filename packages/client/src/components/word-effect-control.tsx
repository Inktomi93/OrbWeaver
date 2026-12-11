// A list's effect on one row: the slider in the scale's words, and the number for the exact value. The slider's drag is a
// draft until it lets go, so one drag is one commit; the number commits as it is typed. The slider takes the row's width and
// the number is the knob row's inline cell, so the stop words under the rail keep the room they need.

import { WORD_EFFECT_BAN, WORD_EFFECT_MAX } from "@orb/contracts/word-lists";
import { Row, Stack } from "@orb/ui/layout";
import { NumberField } from "@orb/ui/number-field";
import { Slider } from "@orb/ui/slider";
import type { ReactElement } from "react";
import { useState } from "react";
import { WORD_EFFECT_NAME, WORD_EFFECT_VALUE_NAME, WORD_SCALE_MARKS, wordEffectText } from "#lib";

export function WordEffectControl({ value, onCommit }: { readonly value: number; readonly onCommit: (next: number) => void }): ReactElement {
  const [draft, setDraft] = useState<number | null>(null);
  const shown = draft ?? value;
  return (
    <Row align="end" gap="field" minWidth="shrinks">
      <Stack grow={true} minWidth="shrinks">
        <Slider
          label={WORD_EFFECT_NAME}
          marks={WORD_SCALE_MARKS}
          max={WORD_EFFECT_MAX}
          min={WORD_EFFECT_BAN}
          onValueChange={(next): void => setDraft(next)}
          onValueCommitted={(next): void => {
            setDraft(null);
            onCommit(next);
          }}
          thumbValueText={wordEffectText(shown)}
          value={shown}
        />
      </Stack>
      <NumberField
        aria-label={WORD_EFFECT_VALUE_NAME}
        layout="inline"
        max={WORD_EFFECT_MAX}
        min={WORD_EFFECT_BAN}
        onValueChange={(next): void => {
          if (next !== null) {
            onCommit(next);
          }
        }}
        step={1}
        value={shown}
      />
    </Row>
  );
}
