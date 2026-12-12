// MacroText — THE ONE way the preset surface prints a template as a template (side-eye F-1 ruling 1,
// 2026-08-03: "braces + chip wins"). Literal prose renders as text; a `{{macro}}` reference renders as an
// inline chip that PRINTS ITS BRACES.
//
// WHY THIS FILE EXISTS. Three spellings of one thing shipped side by side:
//   · `{{char}}` raw mono in the editor textarea — correct, it is the editable SOURCE;
//   · `{{input}}` as a braced chip in the Actions readout — correct;
//   · `char` / `description` / `guided_instruction` BARE in the Prompt view's assembled preview — wrong,
//     and wrong in the one place whose entire job is "here is what the model actually receives". The
//     preview rendered `You are char in an immersive, ongoing roleplay with user.` — broken English in
//     which nothing distinguishes the macro `description` from the word "description", and which leaked
//     the snake_case internal key `guided_instruction` into user-facing copy as if it were prose.
// The braced chip wins because the braces are the vocabulary the user TYPES (so a preview must echo the
// string they would search for), and because the chip is the only thing that makes a placeholder visually
// distinct from the sentence around it. The bare form is unrecoverable — there is nothing to recover FROM.
//
// So the spelling is homed HERE, once, and both readers import it. A renderer is a sanctioned home for
// macro DISPLAY (the tokenizer `scanMacroRuns` is explicitly not a resolver): this file chips a template AS a
// template and resolves nothing.
//
// THE CHIP IS QUIET (crunch-list item 14, "THE BLUE PROBLEM"): the `soft` style, never the solid one. A macro
// reference is a NOUN INSIDE A SENTENCE, and the surface's job here is to show what the model receives — a
// full-saturation `bg-info` lozenge every few words turns a paragraph into a field of blue and out-shouts
// the wire text it annotates. The quiet arm is the mock's own `.tok` treatment (a ~15% info tint + the info
// hue as TEXT), and it is the same 15%-tint +
// hue-text grammar the rack's glyph discs already wear, so the surface speaks ONE muted-info dialect. The
// PALETTE is untouched by design (owner ruling): `--color-info` stays blue; only the pill's weight moves.
//
// THE CHIP IS AN `InlineToken`: a run of prose is a LINE BOX, and an `inline-flex` chip with vertical padding and its
// own line-height builds a box taller than its line — every line carrying a macro shoved its neighbours apart, and the
// chip's side padding detached the following punctuation (`{{user}} 's voice`). `InlineToken` inherits the run's type
// metrics and pads only its sides, at the tight step, so the line boxes of a paragraph are identical with and without
// macros in it.

import type { MacroDiagnostic, MacroRun } from "@orb/kit/macro";
import { Card } from "@orb/ui/card";
import { InlineToken } from "@orb/ui/inline-token";
import { Text } from "@orb/ui/text";
import type { ReactElement, ReactNode } from "react";

export interface MacroTextProps {
  readonly tokens: readonly MacroRun[];
  /**
   * `quoted` (default) frames the run as the bordered mono block the surface uses whenever it QUOTES the
   * wire — what the model receives is an artifact, and dropping the box let it read as one more paragraph
   * of the panel's own copy, which is the one thing a preview must never be mistaken for.
   * `bare` is for a run that already sits inside a box of its own (the assembled preview's click-through
   * block button); a second frame there would be the box-in-box CD2 defect.
   */
  readonly frame?: "quoted" | "bare";
  /** The severity of each macro run the engine flags, keyed by the run's `value`. A flagged chip leaves the info tone for its
   *  severity's, so the chip and the field's own list say one thing about the same text. Absent paints every chip as info. */
  readonly flagged?: ReadonlyMap<string, MacroDiagnostic["severity"]>;
}

/** Both arms preserve authored whitespace and break long unbroken tokens rather than overflowing. The quoted
 *  arm sets the run in a bordered, tinted card; the `bare` arm drops it. */

const FLAGGED_TONES = { error: "destructive", warning: "warning" } as const;

function chipTone(severity: MacroDiagnostic["severity"] | undefined): "info" | "destructive" | "warning" {
  return severity === undefined ? "info" : FLAGGED_TONES[severity];
}

/** A template rendered as a template: prose as text, `{{macro}}` references as braced inline chips. */
export function MacroText({ tokens, frame = "quoted", flagged }: MacroTextProps): ReactElement {
  const run = (
    <Text inset={frame === "quoted" ? "island" : undefined} whitespace="preWrap" cap="code" prose={true} voice="code" wrap="word">
      {tokens.map(
        (token, i): ReactNode =>
          token.kind === "macro" ? (
            // A text token stays a bare string child — strings in a `ReactNode[]` need no key, only
            // elements do. The key is index+value because the run is render-stable per template.
            <InlineToken tone={chipTone(flagged?.get(token.value))} key={`${String(i)}-${token.value}`}>
              {`{{${token.value}}}`}
            </InlineToken>
          ) : (
            token.value
          ),
      )}
    </Text>
  );
  return frame === "quoted" ? (
    <Card padding="none" variant="soft">
      {run}
    </Card>
  ) : (
    run
  );
}
