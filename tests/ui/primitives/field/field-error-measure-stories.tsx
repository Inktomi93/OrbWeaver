import { CtIsolation } from "@orb/testkit/browser";
import { Field } from "@orb/ui/field";
import { Input } from "@orb/ui/input";
import { Stack } from "@orb/ui/layout";
import { TOKENS } from "@orb/ui/tokens";
import type { ReactElement } from "react";

// A server sentence as a refusal carries it: long enough to run past the reading measure in a wide pane.
const LONG_ERROR =
  "This provider doesn't run that model, so the connection was not saved. Pick one from its list, or type an id the provider documents, then save again.";

/** A Field whose error is a long sentence, in a pane far wider than a line of prose should run. */
export function LongErrorStory(): ReactElement {
  return (
    <CtIsolation subject="Field" isolates="A long error sentence inside a pane wider than the reading measure">
      <Stack data-probe="pane" className="inline-full">
        <Field label="Model" error={LONG_ERROR}>
          <Input defaultValue="own-model" />
        </Field>
        <div data-probe="measure" style={{ inlineSize: `var(${TOKENS["reading.measure-prose"].cssVar})`, blockSize: "0" }} />
      </Stack>
    </CtIsolation>
  );
}
