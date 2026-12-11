// Bound select — the `@orb/ui` Select (full explicit anatomy) inside `<Field>` (label association
// flows through FieldRootContext, so no `label` prop is passed to the Select itself). String-valued
// by design: an entity editor's select axes are string-literal unions; a non-string value wants a
// bespoke field, not a widened generic here.

import { Field } from "@orb/ui/field";
import type { SelectItems, SelectOption } from "@orb/ui/select";
import { Select } from "@orb/ui/select";
import type { ReactElement, ReactNode } from "react";
import { CLEAR_VALUE, clearItem } from "./clear-item.ts";
import type { BoundFieldShellProps } from "./use-bound-field.ts";
import { useBoundField } from "./use-bound-field.ts";

interface SelectFieldBase extends BoundFieldShellProps {
  readonly placeholder?: ReactNode;
}

/** `clearLabel` names a first item that clears the field, as the value an unset field runs at ("Model default").
 *  Without it an optional field, once set, cannot be unset from the select. It takes a flat list only. An unset field
 *  with a `placeholder` shows the placeholder, which is where a caller ghosts the value the unset field resolves to. */
export type SelectFieldProps =
  | (SelectFieldBase & { readonly items: SelectItems; readonly clearLabel?: undefined })
  | (SelectFieldBase & { readonly items: readonly SelectOption[]; readonly clearLabel: string });

export function SelectField(props: SelectFieldProps): ReactElement {
  const { field, fieldProps } = useBoundField<string | undefined>(props);
  const items: SelectItems = props.clearLabel === undefined ? props.items : [clearItem(props.clearLabel), ...props.items];
  // Never `undefined`: Base UI reads an undefined value as uncontrolled and logs when the first pick turns it controlled.
  const value = field.state.value ?? (props.clearLabel === undefined || props.placeholder !== undefined ? null : CLEAR_VALUE);
  return (
    <Field {...fieldProps}>
      {/* eslint-disable-next-line jsx-a11y/control-has-associated-label -- association
          flows through Base UI's FieldRootContext at render time (`BaseField.Control` injects
          `aria-labelledby` — packages/ui/src/primitives/select/select.tsx), never as a literal JSX prop on
          this element, so no `control-has-associated-label` option (labelAttributes/controlComponents/depth)
          can see it. */}
      <Select
        items={items}
        placeholder={props.placeholder}
        value={value}
        onValueChange={(next): void => {
          field.handleChange(next === CLEAR_VALUE ? undefined : (next as string));
        }}
        onOpenChange={(open): void => {
          if (!open) {
            field.handleBlur();
          }
        }}
      />
    </Field>
  );
}
