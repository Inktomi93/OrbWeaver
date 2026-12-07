// The own-server section of "Add a connection": what runs behind the URL, and, under More, the protocols it answers.
// Picking a server type fills the ticks from that server's row; the ticks stay the user's to change.

import type { ProviderDef, ProviderId } from "@orb/contracts/inference";
import { DECLARABLE_APIS } from "@orb/contracts/inference";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@orb/ui/collapsible";
import { Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import type { useAddConnectionForm } from "../hooks/use-add-connection-form.ts";
import { protocolTicksOf, serverTypeBase, serverTypeItems } from "../lib/add-connection-form-model.ts";
import { OWN_SERVER_COPY, protocolPathLabel, protocolSwitchLabel } from "../lib/credentials-names.ts";

type AddConnectionForm = ReturnType<typeof useAddConnectionForm>["form"];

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
          <field.SelectField label={OWN_SERVER_COPY.serverType} description={OWN_SERVER_COPY.serverTypeHint} items={serverTypeItems(provider)} />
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
