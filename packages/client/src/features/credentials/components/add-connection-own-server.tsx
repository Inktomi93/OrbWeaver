// The own-server section of "Add a connection": what runs behind the URL, and, under More, the protocols it answers.
// Picking a server type fills the ticks from that server's row; the ticks stay the user's to change. The "What is it?"
// picker is `ServerTypePicker`, which the connection editor composes too, so the two never name the choice differently.

import type { ProviderDef, ProviderId } from "@orb/contracts/inference";
import { DECLARABLE_APIS } from "@orb/contracts/inference";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@orb/ui/collapsible";
import { Field } from "@orb/ui/field";
import { Stack } from "@orb/ui/layout";
import { Select } from "@orb/ui/select";
import { Text } from "@orb/ui/text";
import type { ReactElement, RefObject } from "react";
import type { useAddConnectionForm } from "../hooks/use-add-connection-form.ts";
import { protocolTicksOf, serverTypeBase, serverTypeItems } from "../lib/add-connection-form-model.ts";
import { OWN_SERVER_COPY, protocolPathLabel, protocolSwitchLabel } from "../lib/credentials-names.ts";

type AddConnectionForm = ReturnType<typeof useAddConnectionForm>["form"];

/** The "What is it?" choice, for the add dialog and the connection editor alike: the endpoint row as it is, then each
 *  built-in local server. The caller owns the value and says what the choice does. */
export function ServerTypePicker({
  provider,
  value,
  description,
  disabled = false,
  triggerRef,
  onValueChange,
}: {
  readonly provider: ProviderDef;
  readonly value: ProviderId | "";
  readonly description: string;
  readonly disabled?: boolean;
  readonly triggerRef?: RefObject<HTMLButtonElement | null>;
  readonly onValueChange: (next: ProviderId | "") => void;
}): ReactElement {
  const items = serverTypeItems(provider);
  return (
    <Field label={OWN_SERVER_COPY.serverType} description={description} disabled={disabled}>
      <Select
        items={items}
        {...(triggerRef === undefined ? {} : { triggerRef })}
        value={value}
        onValueChange={(next): void => {
          const picked = items.find((item) => item.value === next);
          if (picked !== undefined) {
            onValueChange(picked.value);
          }
        }}
      />
    </Field>
  );
}

export function OwnServerFields({ form, provider }: { readonly form: AddConnectionForm; readonly provider: ProviderDef }): ReactElement {
  return (
    <>
      <form.AppField
        name="serverType"
        listeners={{
          onChange: ({ value }: { value: ProviderId | "" }): void => {
            form.setFieldValue("protocols", protocolTicksOf(serverTypeBase(provider, value)));
          },
        }}
      >
        {(field): ReactElement => (
          <ServerTypePicker description={OWN_SERVER_COPY.serverTypeHint} onValueChange={field.handleChange} provider={provider} value={field.state.value} />
        )}
      </form.AppField>
      <Collapsible>
        <CollapsibleTrigger>{OWN_SERVER_COPY.more}</CollapsibleTrigger>
        <CollapsiblePanel holds="controls">
          <Stack paddingBlockStart="row" gap="block">
            <Text cap="prose" prose={true} voice="gloss">
              {OWN_SERVER_COPY.protocolsHint}
            </Text>
            {DECLARABLE_APIS.map((api) => (
              <Stack key={api} gap="field">
                <form.AppField name={`protocols.${api}.answers`}>
                  {(field): ReactElement => <field.SwitchField label={protocolSwitchLabel(api)} />}
                </form.AppField>
                <form.AppField name={`protocols.${api}.path`}>
                  {(field): ReactElement => <field.TextField label={protocolPathLabel(api)} placeholder="/v1" autoComplete="off" />}
                </form.AppField>
              </Stack>
            ))}
          </Stack>
        </CollapsiblePanel>
      </Collapsible>
    </>
  );
}
