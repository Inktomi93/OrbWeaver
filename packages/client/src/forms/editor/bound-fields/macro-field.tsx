// Bound macro-aware textarea — useBoundField<string>() binding @orb/ui/macro-textarea inside <Field>.
// The macro catalog is passed in as `suggestions` (ui imports no domain registry). `showTokenCount`
// renders the one kit estimator inside the editor's helper footprint, so it follows the control's measure.

import { estimateTokens } from "@orb/kit/tokens";
import { Field } from "@orb/ui/field";
import type { MacroSuggestion } from "@orb/ui/macro-textarea";
import { MacroTextarea } from "@orb/ui/macro-textarea";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { useDeferredValue } from "react";
import { macroFieldHelper, macroFieldInvalid } from "./macro-field-helper.tsx";
import { macroTokenCountLine } from "./macro-field-names.ts";
import type { BoundFieldShellProps } from "./use-bound-field.ts";
import { useBoundField } from "./use-bound-field.ts";

export interface MacroFieldProps extends BoundFieldShellProps {
  /** The macro catalog to complete against on `{{` (app-level data — the field never imports a registry). */
  readonly suggestions: readonly MacroSuggestion[];
  readonly placeholder?: string;
  readonly rows?: number;
  /** The autosize CEILING in lines (see `MacroTextareaProps.maxRows`) — past it the box scrolls instead of
   *  growing, so a long value cannot push this field's own counter/error off the fold. */
  readonly maxRows?: number;
  readonly disabled?: boolean;
  /** The least height of the box, for a body that is the point of its form. */
  readonly minHeight?: "scrollSm";
  /** Native character cap (see `MacroTextareaProps.maxLength`) — blocks typing/paste past the limit, and
   *  deliberately leaves an already-over-cap STORED value rendered in full for the caller to refuse. */
  readonly maxLength?: number;
  /** Renders a live "~N tokens" line below the field (§6.3) — omit for fields that never reach the
   *  model (e.g. creatorNotes). @defaultValue false */
  readonly showTokenCount?: boolean;
}

export function MacroField(props: MacroFieldProps): ReactElement {
  const { minHeight } = props;
  const { field, fieldProps } = useBoundField<string>(props);
  // The engine runs on the settled text, so a keystroke paints before its diagnostics are worked out.
  const settled = useDeferredValue(field.state.value);
  return (
    <Field {...fieldProps}>
      <MacroTextarea
        value={field.state.value}
        onChange={(next): void => {
          field.handleChange(next);
        }}
        onBlur={field.handleBlur}
        suggestions={props.suggestions}
        disabled={props.disabled ?? false}
        helper={macroFieldHelper(
          settled,
          props.suggestions,
          props.showTokenCount === true ? (
            <Text as="span" flow="block" textAlign="end" ink="muted" voice="datum">
              {macroTokenCountLine(estimateTokens(field.state.value))}
            </Text>
          ) : undefined,
        )}
        invalid={macroFieldInvalid(settled, props.suggestions)}
        // A GHOST IS WHAT AN EMPTY FIELD SHOWS (side-eye F-3's second half). The browser never paints a
        // placeholder over a non-empty value, but the ATTRIBUTE stays in the a11y tree — so a template
        // field whose stored value happens to equal its own factory default carried the identical
        // 270-character string twice, once as the value and once as a description. Forwarding the ghost
        // only while the field is empty makes the tree say what the screen says.
        {...(props.placeholder === undefined || field.state.value !== "" ? {} : { placeholder: props.placeholder })}
        {...(props.rows === undefined ? {} : { rows: props.rows })}
        {...(props.maxRows === undefined ? {} : { maxRows: props.maxRows })}
        {...(props.maxLength === undefined ? {} : { maxLength: props.maxLength })}
        {...(minHeight === undefined ? {} : { minHeight })}
      />
    </Field>
  );
}
