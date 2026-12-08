// The own-server parts of "Add a connection": what runs behind the URL, and the collapsed More that holds everything else
// the server can be told. The dialog asks only for the URL, the key, the model and "What is it?"; the protocols, extra
// headers, protocol pin, label and background switch wait under More, and a turn's refusal later fixes the rest where it
// shows. Picking a server type fills the protocol ticks from that server's row; the ticks stay the user's to change.
// More opens itself when a field inside it holds a refusal, so a submit never fails on a field the user cannot see.
// The "What is it?" picker is `ServerTypePicker`, which the connection editor composes too, so the two never name the
// choice differently.

import type { DeclarableApi, ProviderDef, ProviderId } from "@orb/contracts/inference";
import { DECLARABLE_APIS } from "@orb/contracts/inference";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@orb/ui/collapsible";
import { Field } from "@orb/ui/field";
import { Stack } from "@orb/ui/layout";
import { Select } from "@orb/ui/select";
import { Text } from "@orb/ui/text";
import type { ReactElement, ReactNode, RefObject } from "react";
import { useEffect, useState } from "react";
import type { useAddConnectionForm } from "../hooks/use-add-connection-form.ts";
import type { AddConnectionFormValues } from "../lib/add-connection-form-model.ts";
import { protocolTicksOf, serverTypeBase, serverTypeItems } from "../lib/add-connection-form-model.ts";
import { OWN_SERVER_COPY, protocolPathLabel, protocolSwitchLabel } from "../lib/credentials-names.ts";

type AddConnectionForm = ReturnType<typeof useAddConnectionForm>["form"];
type FormState = AddConnectionForm["state"];

/** The form fields More holds besides the protocol ticks. */
const MORE_FIELDS = ["headers", "api", "label", "allowBackground"] as const satisfies readonly (keyof AddConnectionFormValues)[];

function protocolFieldNames(api: DeclarableApi): readonly [`protocols.${DeclarableApi}.answers`, `protocols.${DeclarableApi}.path`] {
  return [`protocols.${api}.answers`, `protocols.${api}.path`];
}

const MORE_FIELD_NAMES: readonly (keyof FormState["fieldMeta"])[] = [...MORE_FIELDS, ...DECLARABLE_APIS.flatMap(protocolFieldNames)];

/** The More fields holding a refusal the user is owed: one a submit judged, or one the server placed. */
function refusedMoreFields(state: FormState): readonly (keyof FormState["fieldMeta"])[] {
  return MORE_FIELD_NAMES.filter((name) => {
    const meta = state.fieldMeta[name];
    return meta !== undefined && meta.errors.length > 0 && (meta.isTouched || state.submissionAttempts > 0);
  });
}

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

/** The add dialog's "What is it?": a pick re-fills the protocol ticks from the picked server's row. */
export function ServerTypeField({ form, provider }: { readonly form: AddConnectionForm; readonly provider: ProviderDef }): ReactElement {
  return (
    <form.AppField
      name="serverType"
      listeners={{
        onChange: ({ value }: { value: ProviderId | "" }): void => {
          form.setFieldValue("protocols", protocolTicksOf(serverTypeBase(provider, value)));
        },
      }}
    >
      {(field): ReactElement => (
        <ServerTypePicker
          description={OWN_SERVER_COPY.serverTypeHint}
          // A touched field is the user's own pick, which a listing's detected server never replaces.
          onValueChange={(next): void => {
            field.handleChange(next);
            field.handleBlur();
          }}
          provider={provider}
          value={field.state.value}
        />
      )}
    </form.AppField>
  );
}

/** The collapsed More: the protocol ticks, then the fields the caller passes. */
export function OwnServerMore({ form, children }: { readonly form: AddConnectionForm; readonly children: ReactNode }): ReactElement {
  return (
    <form.Subscribe selector={(state): string => refusedMoreFields(state).join(" ")}>
      {(refused): ReactElement => (
        <MorePanel form={form} refused={refused}>
          {children}
        </MorePanel>
      )}
    </form.Subscribe>
  );
}

function MorePanel({ form, refused, children }: { readonly form: AddConnectionForm; readonly refused: string; readonly children: ReactNode }): ReactElement {
  const [open, setOpen] = useState(false);
  const [seenRefused, setSeenRefused] = useState("");
  if (refused !== seenRefused) {
    setSeenRefused(refused);
    if (refused !== "") {
      setOpen(true);
    }
  }
  // A field judged while More was closed was never mounted, so the submit did not touch it; touch it, so it says its
  // refusal once it shows.
  useEffect(() => {
    const names = refused.split(" ");
    for (const name of MORE_FIELD_NAMES.filter((candidate) => names.includes(candidate))) {
      form.setFieldMeta(name, (prev) => (prev.isTouched ? prev : { ...prev, isTouched: true }));
    }
  }, [form, refused]);
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger>{OWN_SERVER_COPY.more}</CollapsibleTrigger>
      <CollapsiblePanel holds="controls">
        <Stack paddingBlockStart="row" gap="block">
          <Text cap="prose" prose={true} voice="gloss">
            {OWN_SERVER_COPY.protocolsHint}
          </Text>
          {DECLARABLE_APIS.map((api) => (
            <Stack key={api} gap="field">
              <form.AppField name={`protocols.${api}.answers`}>{(field): ReactElement => <field.SwitchField label={protocolSwitchLabel(api)} />}</form.AppField>
              <form.AppField name={`protocols.${api}.path`}>
                {(field): ReactElement => <field.TextField label={protocolPathLabel(api)} placeholder="/v1" autoComplete="off" />}
              </form.AppField>
            </Stack>
          ))}
          {children}
        </Stack>
      </CollapsiblePanel>
    </Collapsible>
  );
}
