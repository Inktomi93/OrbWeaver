// A list's effect as a pill: the scale step's tone and word from one vocabulary, worded with the step and its strength.

import { Badge, STATUS_PILL_VARIANT } from "@orb/ui/badge";
import type { ReactElement } from "react";
import type { WordScaleStep } from "#lib";
import { WORD_SCALE_WORDS, wordEffectText, wordScaleStep } from "#lib";
import type { StatusVocabulary } from "./status-chip.tsx";

const WORD_SCALE_VOCABULARY: StatusVocabulary<WordScaleStep> = {
  ban: { label: WORD_SCALE_WORDS.ban, tone: "destructive" },
  push: { label: WORD_SCALE_WORDS.push, tone: "warning" },
  none: { label: WORD_SCALE_WORDS.none, tone: "neutral" },
  boost: { label: WORD_SCALE_WORDS.boost, tone: "success" },
};

export function WordEffectBadge({ effect }: { readonly effect: number }): ReactElement {
  const { tone } = WORD_SCALE_VOCABULARY[wordScaleStep(effect)];
  return (
    <Badge tone={tone} variant={STATUS_PILL_VARIANT[tone]}>
      {wordEffectText(effect)}
    </Badge>
  );
}
