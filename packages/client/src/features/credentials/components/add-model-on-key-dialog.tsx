// "Add another model on this key" (inference program §5.3a, the second no-defaults survivability action;
// the connections list mock, Board B). Opened from a saved connection's row menu, it pre-fills
// everything the new row shares with that one — provider, credential, and for an endpoint row its URL, api,
// transport and what it states about the server (`serverStatementsOf`) — and lands on the model picker. The catalog is the saved row's own `connection.catalogModels`:
// the new row reads the same key against the same provider, so that list is exactly what the key can reach.
//
// A failed or empty catalog is the picker's typed arm, never an error boundary for the dialog: the read dials
// the provider (or the user's own box), and a model can still be named by id where policy permits it.
//
// A save goes on to the add dialog's limits step, the same component and read, so a model whose window is a guess is
// asked for its real limits here as it is there. The dialog is a `DismissDialog` whose two stages draw their own footers.

import type { ProviderDef } from "@orb/contracts/inference";
import { providerDisplayLabel } from "@orb/contracts/inference";
import { errorMessage } from "@orb/kit/error-message";
import { Stack } from "@orb/ui/layout";
import { useQueryClient } from "@tanstack/react-query";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { ReactElement } from "react";
import { useId, useState } from "react";
import { CommitFooter, DismissDialog, QueryBoundary } from "#components";
import type { Invalidation, Trpc } from "#data";
import { connectionCatalogOptions, peekQueryData, useSuspenseQuery } from "#data";
import { touchedFieldError } from "#forms/editor";
import { connectionHost, notify } from "#lib";
import { pushRecentModel } from "#state";
import { useAddModelOnKeyForm } from "../hooks/use-add-model-on-key-form.ts";
import { useCreateConnection } from "../hooks/use-connections-mutations.ts";
import { useSignInCheckAfterSave } from "../hooks/use-sign-in-check.ts";
import { ADD_DIALOG_COPY, CONNECTION_FORM_COPY, modelIdExample } from "../lib/add-connection-form-model.ts";
import type { AddModelOnKeyFormValues, addModelScope } from "../lib/add-model-on-key-form-model.ts";
import { addModelActionGloss, addModelActionLabel } from "../lib/add-model-on-key-form-model.ts";
import { serverStatementsOf } from "../lib/connection-route-scope.ts";
import { CONNECTION_LABEL_FIELD_NAME } from "../lib/credentials-names.ts";
import { failedCatalogSource, modelCheckOf, modelListSource, typedModelAllowed } from "../lib/model-picker-model.ts";
import { ConnectionLimitsStep } from "./connection-limits-step.tsx";
import type { ModelPickerProps } from "./model-picker.tsx";
import { ModelPicker } from "./model-picker.tsx";

type ConnectionListItem = inferOutput<Trpc["connection"]["list"]>[number];
type AddModelScope = NonNullable<ReturnType<typeof addModelScope>>;
type ModelCatalogSource = ModelPickerProps["source"];

export interface AddModelOnKeyDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The saved row the new connection copies its provider, key and address from. */
  readonly connection: ConnectionListItem;
  readonly provider: ProviderDef;
  readonly scope: AddModelScope;
  readonly trpc: Trpc;
  readonly invalidation: Invalidation;
}

type CreatedConnection = inferOutput<Trpc["connection"]["create"]>;

/** What the dialog is doing: picking the model, or asking for the real limits of the row just saved. */
type AddModelStep = { readonly kind: "add" } | { readonly kind: "limits"; readonly created: CreatedConnection };

const ADD_MODEL_STEP: AddModelStep = { kind: "add" };

export function AddModelOnKeyDialog({ open, onOpenChange, connection, provider, scope, trpc, invalidation }: AddModelOnKeyDialogProps): ReactElement {
  const [step, setStep] = useState<AddModelStep>(ADD_MODEL_STEP);
  // Every close starts the next open at the model picker.
  const changeOpen = (next: boolean): void => {
    if (!next) {
      setStep(ADD_MODEL_STEP);
    }
    onOpenChange(next);
  };
  const limits = step.kind === "limits";
  return (
    <DismissDialog
      closeButton={true}
      description={limits ? ADD_DIALOG_COPY.limits.description : addModelActionGloss(scope, providerDisplayLabel(provider))}
      onOpenChange={changeOpen}
      open={open}
      size="wide"
      title={limits ? ADD_DIALOG_COPY.limits.title : addModelActionLabel(scope)}
    >
      {step.kind === "limits" ? (
        <ConnectionLimitsStep
          connectionId={step.created.id}
          declared={step.created.declared}
          invalidation={invalidation}
          onDone={(): void => changeOpen(false)}
          providerId={step.created.providerId}
          trpc={trpc}
        />
      ) : (
        <AddModelOnKeyBody
          connection={connection}
          invalidation={invalidation}
          onSaved={(created): void => setStep({ kind: "limits", created })}
          provider={provider}
          scope={scope}
          trpc={trpc}
        />
      )}
    </DismissDialog>
  );
}

function AddModelOnKeyBody({
  connection,
  provider,
  scope,
  trpc,
  invalidation,
  onSaved,
}: {
  readonly connection: ConnectionListItem;
  readonly provider: ProviderDef;
  readonly scope: AddModelScope;
  readonly trpc: Trpc;
  readonly invalidation: Invalidation;
  /** Called once the row exists; the dialog goes on to ask for its limits where they are a guess. */
  readonly onSaved: (created: CreatedConnection) => void;
}): ReactElement {
  const queryClient = useQueryClient();
  const formId = useId();
  const providerLabel = providerDisplayLabel(provider);
  const createConnection = useCreateConnection({ trpc, invalidation, failureShownInline: "the add-model dialog's own error toast" });
  const checkSignIn = useSignInCheckAfterSave({ trpc, invalidation });
  const catalogKey = trpc.connection.catalogModels.queryKey({ connectionId: connection.id });

  const save = async (values: AddModelOnKeyFormValues): Promise<AddModelOnKeyFormValues> => {
    const catalog = peekQueryData(queryClient, catalogKey);
    const source: ModelCatalogSource = catalog === undefined ? { status: "loading" } : modelListSource(catalog, null);
    const label = values.label.trim();
    const modelCheck = modelCheckOf(source, values.model);
    const carried = serverStatementsOf(connection.declared, provider);
    const created = await createConnection.mutateAsync({
      providerId: connection.providerId,
      credentialId: connection.credentialId,
      baseUrl: connection.baseUrl,
      api: connection.api,
      transport: connection.transport,
      ...(carried === null ? {} : { declared: carried }),
      model: values.model.trim(),
      ...(label !== "" ? { label } : {}),
      allowBackground: values.allowBackground,
      modelCheck,
    });
    checkSignIn(provider, created);
    // Recent holds models a connection was SAVED with, from the list; a pick alone never reorders the list.
    if (modelCheck === "listed") {
      pushRecentModel(provider.id, values.model.trim());
    }
    onSaved(created);
    return values;
  };

  const { form } = useAddModelOnKeyForm({ mountKey: `add-model-on-key-${connection.id}`, serverValues: undefined, save });
  const listOwner = connectionHost(connection.baseUrl) ?? providerLabel;

  const submit = (): void => {
    form.handleSubmit().catch((err: unknown) => notify.error({ title: CONNECTION_FORM_COPY.submitFailed, description: errorMessage(err) }));
  };

  return (
    <>
      <form
        aria-label={addModelActionLabel(scope)}
        id={formId}
        noValidate={true}
        onSubmit={(event): void => {
          event.preventDefault();
          submit();
        }}
      >
        <Stack gap="block">
          <form.AppField name="model">
            {(field): ReactElement => {
              const picker: Omit<ModelPickerProps, "source"> = {
                currentModel: connection.model,
                error: touchedFieldError(field.state.meta),
                listOwner,
                onValueChange: field.handleChange,
                placeholder: modelIdExample(provider),
                recentKey: provider.id,
                typedAllowed: typedModelAllowed(provider),
                value: field.state.value,
              };
              return (
                <QueryBoundary
                  resetKeys={[connection.id]}
                  fallback={<ModelPicker {...picker} source={{ status: "loading" }} />}
                  renderError={(error, retry): ReactElement => <ModelPicker {...picker} source={failedCatalogSource(error, retry)} />}
                >
                  <SavedCatalogPicker connectionId={connection.id} picker={picker} trpc={trpc} />
                </QueryBoundary>
              );
            }}
          </form.AppField>
          <form.AppField name="label">
            {(field): ReactElement => (
              <field.TextField
                label={CONNECTION_LABEL_FIELD_NAME}
                hint={CONNECTION_FORM_COPY.labelHint}
                placeholder={`${providerLabel} · …`}
                autoComplete="off"
              />
            )}
          </form.AppField>
          <form.AppField name="allowBackground">
            {(field): ReactElement => (
              <field.SwitchField label={CONNECTION_FORM_COPY.backgroundLabel} description={CONNECTION_FORM_COPY.backgroundDescription} />
            )}
          </form.AppField>
        </Stack>
      </form>
      <form.Subscribe selector={(state): readonly [boolean, boolean] => [state.canSubmit, state.isSubmitting] as const}>
        {([canSubmit, isSubmitting]): ReactElement => (
          <CommitFooter
            formId={formId}
            submit={{ label: CONNECTION_FORM_COPY.submit, disabled: !canSubmit || isSubmitting, loading: isSubmitting, onSubmit: submit }}
          />
        )}
      </form.Subscribe>
    </>
  );
}

/** The saved row's catalog, read through the one catalog door. `retry: false`: a failed or empty list is the
 *  typed arm with its own "Try the list again", not three silent re-dials behind a skeleton. */
function SavedCatalogPicker({
  connectionId,
  picker,
  trpc,
}: {
  readonly connectionId: ConnectionListItem["id"];
  readonly picker: Omit<ModelPickerProps, "source">;
  readonly trpc: Trpc;
}): ReactElement {
  const catalog = useSuspenseQuery({ ...connectionCatalogOptions(trpc, { connectionId }), retry: false });
  // `refetch` resolves with the query's own state (a failed read lands in `catalog`, not a rejection).
  const retry = (): void => void catalog.refetch().catch(globalThis.reportError);
  return <ModelPicker {...picker} source={catalog.isRefetching ? { status: "loading" } : modelListSource(catalog.data, retry)} />;
}
