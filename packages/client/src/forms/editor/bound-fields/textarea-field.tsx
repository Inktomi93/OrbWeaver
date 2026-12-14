// Bound multi-line field — `<Textarea>` (native `field-sizing: content` autosize) inside `<Field>`.
// Controlled always (see text-field.tsx — the reseed lifecycle depends on it).
//
// A capped field (`maxLength`) takes the cap from the contract that enforces it: the box takes no more than the cap, so
// typing and a paste stop there, a counter shows near it, and the box stops growing at the capped-field ceiling. Text
// past the cap can still arrive by script, such as a draft an older build saved; the field then states the refusal as
// its error. It is not a form validator: an invalid form saves nothing, and a capped field must never hold back the
// fields saved beside it, so the surface's save leaves an over-cap value out.

import { Field } from "@orb/ui/field";
import { Textarea } from "@orb/ui/textarea";
import type { ReactElement } from "react";
import { CAPPED_FIELD_MAX_ROWS, cappedFieldOverMessage } from "#src/forms/capped-field-model.ts";
import { CappedFieldCounter } from "../capped-field.tsx";
import type { BoundFieldShellProps } from "./use-bound-field.ts";
import { useBoundField } from "./use-bound-field.ts";

export interface TextareaFieldProps extends BoundFieldShellProps {
  readonly placeholder?: string;
  readonly rows?: number;
  /** The character cap, from the contract that enforces it — never a re-spelled literal. */
  readonly maxLength?: number;
}

export function TextareaField(props: TextareaFieldProps): ReactElement {
  const { field, fieldProps } = useBoundField<string>(props);
  const { maxLength } = props;
  const value = field.state.value;
  const over = maxLength === undefined ? 0 : value.length - maxLength;
  return (
    <Field {...fieldProps} error={fieldProps.error ?? (maxLength !== undefined && over > 0 ? cappedFieldOverMessage(over, maxLength) : null)}>
      <Textarea
        value={value}
        onChange={(e): void => {
          field.handleChange(e.target.value);
        }}
        onBlur={field.handleBlur}
        placeholder={props.placeholder}
        rows={props.rows}
        {...(maxLength === undefined ? {} : { maxLength, maxRows: CAPPED_FIELD_MAX_ROWS })}
      />
      {maxLength === undefined ? null : <CappedFieldCounter length={value.length} max={maxLength} />}
    </Field>
  );
}
