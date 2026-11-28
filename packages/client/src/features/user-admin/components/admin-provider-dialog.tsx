// The provider dialog (Settings → Admin → Providers): adds an admin provider row, or edits one. A COMPONENT so the Dialog
// root is legal. Button-gated over `useAdminProviderForm`; the save parses the form with the provider schema, then sends
// the whole row to create or the changed fields to edit. A refusal keeps the dialog open and says why inline.
// In edit mode the endpoint fields (id, wire, dialect, sign-in, base URL) render disabled: the server refuses to move
// them, because users' keys are sent to that server.

import type { AdminProviderView, ProviderDef } from "@orb/contracts/inference";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { useState } from "react";
import { DialogFailure, FormDialogPopup, FormDialogRoot } from "#components";
import { useInvalidation, useTRPC } from "#data";
import { rethrowUnlessTrpcFailure } from "#lib";
import { useCreateAdminProvider, useUpdateAdminProvider } from "../hooks/use-admin-mutations.ts";
import { useAdminProviderForm } from "../hooks/use-admin-provider-form.ts";
import type { AdminProviderFormValues } from "../lib/admin-provider-model.ts";
import {
  AUTH_ITEMS,
  adminProviderDraft,
  adminProviderFormValuesOf,
  adminProviderPatch,
  adminProviderRefusalText,
  CATALOG_ITEMS,
  DIALECT_ITEMS,
  providerTakesBaseUrl,
  WIRE_ITEMS,
  wireApiItems,
  wireTaskItems,
} from "../lib/admin-provider-model.ts";
import {
  ADMIN_ADD_PROVIDER_NAME,
  ADMIN_EDIT_PROVIDER_NAME,
  ADMIN_PROVIDER_APIS_NAME,
  ADMIN_PROVIDER_AUTH_NAME,
  ADMIN_PROVIDER_BASE_URL_NAME,
  ADMIN_PROVIDER_CATALOG_NAME,
  ADMIN_PROVIDER_DIALECT_NAME,
  ADMIN_PROVIDER_DOCS_URL_NAME,
  ADMIN_PROVIDER_ENDPOINT_FIXED_NOTE,
  ADMIN_PROVIDER_ID_NAME,
  ADMIN_PROVIDER_LABEL_NAME,
  ADMIN_PROVIDER_METERED_NAME,
  ADMIN_PROVIDER_SERVES_NAME,
  ADMIN_PROVIDER_WIRE_NAME,
  adminProviderSubmitLabel,
} from "../lib/user-admin-names.ts";

export interface AdminProviderDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The row to edit; absent for a new row. */
  readonly editing?: AdminProviderView | undefined;
}

/** The dialog shell; the form body mounts fresh per open (Base UI unmounts closed popups). */
export function AdminProviderDialog({ open, onOpenChange, editing }: AdminProviderDialogProps): ReactElement {
  return (
    <FormDialogRoot onOpenChange={onOpenChange} open={open}>
      <ProviderFormBody editing={editing?.provider} onDone={(): void => onOpenChange(false)} />
    </FormDialogRoot>
  );
}

function ProviderFormBody({ editing, onDone }: { readonly editing: ProviderDef | undefined; readonly onDone: () => void }): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const failureShownInline = "the provider dialog's alert line";
  const create = useCreateAdminProvider({ trpc, invalidation, failureShownInline });
  const update = useUpdateAdminProvider({ trpc, invalidation, failureShownInline });
  const [problems, setProblems] = useState<readonly string[]>([]);
  const mode = editing === undefined ? "create" : "edit";
  const pending = create.isPending || update.isPending;
  const failure = create.error ?? update.error;

  const save = async (values: AdminProviderFormValues): Promise<AdminProviderFormValues> => {
    const draft = adminProviderDraft(values);
    setProblems(draft.ok ? [] : draft.problems);
    if (!draft.ok) {
      return values;
    }
    if (editing === undefined) {
      await create.mutateAsync({ provider: draft.row });
    } else {
      await update.mutateAsync({ providerId: editing.id, patch: adminProviderPatch(editing, draft.row) });
    }
    onDone();
    return values;
  };

  const { form } = useAdminProviderForm({
    mountKey: editing === undefined ? "admin-provider-create" : `admin-provider-edit-${editing.id}`,
    serverValues: editing === undefined ? undefined : adminProviderFormValuesOf(editing),
    save,
  });
  const fixed = editing !== undefined;

  return (
    <FormDialogPopup
      description="A provider is a server every user can pick for a connection. Each user signs in with their own key."
      submit={{
        label: adminProviderSubmitLabel(mode, pending),
        disabled: pending,
        onSubmit: (): void => {
          // The save's failure is already said inline; the rethrow carries nothing new.
          form.handleSubmit().catch(rethrowUnlessTrpcFailure);
        },
      }}
      title={editing === undefined ? ADMIN_ADD_PROVIDER_NAME : ADMIN_EDIT_PROVIDER_NAME}
    >
      {fixed ? (
        <Text cap="prose" voice="gloss">
          {ADMIN_PROVIDER_ENDPOINT_FIXED_NOTE}
        </Text>
      ) : null}
      <form.AppField name="id">
        {(field): ReactElement => (
          <field.TextField
            label={ADMIN_PROVIDER_ID_NAME}
            description="Lowercase letters, digits and dashes. Users never see it."
            placeholder="e.g. acme-cloud"
            autoComplete="off"
            disabled={fixed}
          />
        )}
      </form.AppField>
      <form.AppField name="label">
        {(field): ReactElement => <field.TextField label={ADMIN_PROVIDER_LABEL_NAME} placeholder="e.g. Acme Cloud" autoComplete="off" />}
      </form.AppField>
      <form.AppField name="wire">
        {(field): ReactElement => <field.SelectField label={ADMIN_PROVIDER_WIRE_NAME} items={WIRE_ITEMS} disabled={fixed} />}
      </form.AppField>
      <form.Subscribe selector={(state): AdminProviderFormValues["wire"] => state.values.wire}>
        {(wire): ReactElement => (
          <>
            {wire === "openai-compat" ? (
              <form.AppField name="dialect">
                {(field): ReactElement => <field.SelectField label={ADMIN_PROVIDER_DIALECT_NAME} items={DIALECT_ITEMS} disabled={fixed} />}
              </form.AppField>
            ) : null}
            <form.AppField name="auth">
              {(field): ReactElement => (
                <field.SelectField
                  label={ADMIN_PROVIDER_AUTH_NAME}
                  description="endpoint: each connection names its own server. apiKey or oauthToken: this row names the server."
                  items={AUTH_ITEMS}
                  disabled={fixed}
                />
              )}
            </form.AppField>
            <form.Subscribe selector={(state): AdminProviderFormValues["auth"] => state.values.auth}>
              {(auth): ReactElement | null =>
                providerTakesBaseUrl(wire, auth) ? (
                  <form.AppField name="baseUrl">
                    {(field): ReactElement => (
                      <field.TextField label={ADMIN_PROVIDER_BASE_URL_NAME} placeholder="https://api.example.com/v1" autoComplete="off" disabled={fixed} />
                    )}
                  </form.AppField>
                ) : null
              }
            </form.Subscribe>
            <form.AppField name="apis">
              {(field): ReactElement => <field.MultiToggleField label={ADMIN_PROVIDER_APIS_NAME} items={wireApiItems(wire)} />}
            </form.AppField>
            <form.AppField name="serves">
              {(field): ReactElement => (
                <field.MultiToggleField
                  label={ADMIN_PROVIDER_SERVES_NAME}
                  description="Leave all off to serve every task the wire can."
                  items={wireTaskItems(wire)}
                />
              )}
            </form.AppField>
          </>
        )}
      </form.Subscribe>
      <form.AppField name="catalog">{(field): ReactElement => <field.SelectField label={ADMIN_PROVIDER_CATALOG_NAME} items={CATALOG_ITEMS} />}</form.AppField>
      <form.AppField name="metered">
        {(field): ReactElement => <field.SwitchField label={ADMIN_PROVIDER_METERED_NAME} description="Calls cost money, so users see spend for it." />}
      </form.AppField>
      <form.AppField name="docsUrl">
        {(field): ReactElement => <field.TextField label={ADMIN_PROVIDER_DOCS_URL_NAME} placeholder="https://docs.example.com" autoComplete="off" />}
      </form.AppField>
      {problems.length === 0 ? null : <DialogFailure>{problems.join(" ")}</DialogFailure>}
      {failure === null ? null : <DialogFailure>{adminProviderRefusalText(failure)}</DialogFailure>}
    </FormDialogPopup>
  );
}
