import { CtIsolation } from "@orb/testkit/browser";
import type { ComboboxChipDetail } from "@orb/ui/combobox";
import { Combobox } from "@orb/ui/combobox";
import type { ReactElement } from "react";
import { useState } from "react";
import { HELD, MISSING, MISSING_NOTE, SUGGESTIONS } from "./suggestions-only-cases.ts";

/** A suggestions-only field over a fixed list, holding one value the list does not offer, which reads as needing attention. */
export function SuggestionsOnlyStory(): ReactElement {
  const [chips, setChips] = useState<readonly string[]>([HELD, MISSING]);
  return (
    <CtIsolation subject="Combobox" isolates="Only a suggestion commits, and a chip's tone and description come from its value">
      <Combobox
        aria-label="Lists"
        chipDetail={(value): ComboboxChipDetail | undefined => (SUGGESTIONS.includes(value) ? undefined : { tone: "destructive", description: MISSING_NOTE })}
        freeText={false}
        items={SUGGESTIONS}
        onValueChange={(next): void => setChips(next)}
        value={chips}
      />
      <output aria-label="Committed chips">{chips.join("|")}</output>
    </CtIsolation>
  );
}
