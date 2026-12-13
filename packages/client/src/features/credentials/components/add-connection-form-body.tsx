// Connection authoring; selected saved keys stay metadata-only and catalog answers name their exact draft.

import type { CredentialView } from "@orb/contracts/credentials";
import type { ChatApi, ModelCheck, ProviderDef, ProviderId } from "@orb/contracts/inference";
import { CONNECTION_OP_CODES } from "@orb/contracts/inference";
import { errorMessage } from "@orb/kit/error-message";
import { Stack } from "@orb/ui/layout";
import type { SelectItems } from "@orb/ui/select";
import { Text } from "@orb/ui/text";
import type { inferInput, inferOutput } from "@trpc/tanstack-react-query";
import type { ReactElement } from "react";
import { useEffect, useId, useRef, useState } from "react";
import { CommitFooter } from "#components";
import type { Invalidation, Trpc } from "#data";
import type { ConnectionFieldRefusal, ConnectionRefusalTarget } from "#lib";
import { connectionFieldRefusalOf, trpcErrorReason } from "#lib";
import { pushRecentModel } from "#state";
import { useAddConnectionForm } from "../hooks/use-add-connection-form.ts";
import { useAddCredentialOwned, useCreateConnection, useDraftCatalogModels } from "../hooks/use-connections-mutations.ts";
import { useSignInCheckAfterSave } from "../hooks/use-sign-in-check.ts";
import type { AddConnectionFormValues } from "../lib/add-connection-form-model.ts";
import {
  ADD_CONNECTION_DEFAULTS,
  ADD_DIALOG_COPY,
  acceptsKey,
  CONNECTION_FORM_COPY,
  detectedServerPreselect,
  draftModelReason,
  formHoldsRefusalTarget,
  keyStorageBlocks,
  listingKeyFor,
  listsInDialog,
  listsOnPick,
  NO_DETECTION,
  needsBaseUrl,
  ownServerDeclaration,
  protocolTicksOf,
  refusalClauseOf,
  SAVED_KEY_UNAVAILABLE,
  sameFormValues,
  submitFailureSentence,
  URL_REFUSAL_CODES,
} from "../lib/add-connection-form-model.ts";
import { endpointAuthorityOf } from "../lib/connection-editor-model.ts";
import { CONNECTION_PROVIDER_FIELD_NAME } from "../lib/connections-copy.ts";
import { KEY_REFUSED_SAVE_REASON } from "../lib/credentials-names.ts";
import { failedCatalogSource, modelCheckOf, modelListSource } from "../lib/model-picker-model.ts";
import { parseHeaders } from "../lib/pasted-fields.ts";
import { AddConnectionFailure } from "./add-connection-failure.tsx";
import type { HeldKey } from "./add-connection-provider-fields.tsx";
import { ProviderFields } from "./add-connection-provider-fields.tsx";
import type { DraftListing } from "./draft-models-check.tsx";
import type { ModelPickerProps } from "./model-picker.tsx";

type ModelCatalogSource = ModelPickerProps["source"];
type ConnectionView = inferOutput<Trpc["connection"]["create"]>;
const UTILITY_BACKGROUND_NOTE = "Allow background work is on for this connection, so it can run your summaries, captions and extraction.";

/** Metadata-only credential choices and the dialog's composition dependencies. */
export interface AddConnectionFormBodyProps {
  readonly credentials: readonly CredentialView[];
  readonly trpc: Trpc;
  readonly invalidation: Invalidation;
  readonly purpose: "connection" | "utility";
  readonly onSaved: (created: ConnectionView) => void;
  readonly onCancel: (() => void) | undefined;
  /** The deployment can store a secret; off ⇒ a provider that needs one cannot be added. */
  readonly keyStorage: boolean;
  readonly pickerItems: SelectItems;
  /** The form holds the picked provider, or `""` before a pick. */
  readonly providerOf: (id: ProviderId | "") => ProviderDef | undefined;
}

type CreateConnectionInput = inferInput<Trpc["connection"]["create"]>;

/** The form field each refusal target lands on; a refusal of the row itself has none. */
const FORM_FIELD_OF_TARGET = {
  label: "label",
  provider: "providerId",
  api: "api",
  baseUrl: "baseUrl",
  model: "model",
  credential: "credentialId",
  route: null,
  connection: null,
} as const satisfies Record<ConnectionRefusalTarget, keyof AddConnectionFormValues | null>;

/** The `connection.create` input for a submitted draft. No secret rides it: the key is referenced by id. */
function connectionInput(args: {
  readonly provider: ProviderDef;
  readonly values: AddConnectionFormValues;
  readonly credentialId: CredentialView["id"] | null;
  readonly modelCheck: ModelCheck;
  readonly purpose: AddConnectionFormBodyProps["purpose"];
  /** The server type is the user's own pick; otherwise it is only what detection guessed, and the connection states none. */
  readonly serverTypePicked: boolean;
}): CreateConnectionInput {
  const { provider, values } = args;
  const label = values.label.trim();
  const headers = parseHeaders(values.headers);
  const declared = ownServerDeclaration(provider, values, args.serverTypePicked);
  return {
    providerId: provider.id,
    credentialId: args.credentialId,
    baseUrl: needsBaseUrl(provider) ? values.baseUrl.trim() : null,
    ...(needsBaseUrl(provider) && Object.keys(headers).length > 0 ? { transport: { headers } } : {}),
    model: values.model.trim(),
    ...(label !== "" ? { label } : {}),
    ...(values.api === "auto" ? {} : { api: values.api as ChatApi }),
    allowBackground: args.purpose === "utility" || values.allowBackground,
    modelCheck: args.modelCheck,
    ...(declared === undefined ? {} : { declared }),
  };
}

/** Retains minted credentials across partial-write retries instead of minting another key. */
export function AddConnectionFormBody({
  trpc,
  invalidation,
  purpose,
  onSaved,
  onCancel,
  credentials,
  keyStorage,
  pickerItems,
  providerOf,
}: AddConnectionFormBodyProps): ReactElement {
  const deps = { trpc, invalidation };
  const addCredential = useAddCredentialOwned({ ...deps, failureShownInline: "the add-connection form's submit failure line" });
  const createConnection = useCreateConnection({ ...deps, failureShownInline: "the add-connection form's submit failure line" });
  const checkSignIn = useSignInCheckAfterSave(deps);
  const draftModels = useDraftCatalogModels({ ...deps, failureShownInline: "the add-connection form's catalog line" });
  const [listing, setListing] = useState<DraftListing | null>(null);
  const [held, setHeld] = useState<HeldKey | null>(null);
  // Whether the user chose "What is it?" themselves; a detected type is only a guess and may be replaced by a later answer.
  const serverTypePicked = useRef(false);
  // The failed submit's error itself (a caught value) and the draft it failed for, stated once inline by
  // `AddConnectionFailure` while the draft is unchanged.
  const [submitFailure, setSubmitFailure] = useState<{ readonly error: unknown; readonly values: AddConnectionFormValues } | null>(null);
  const [refusedAuthority, setRefusedAuthority] = useState<string | null>(null);
  const failureRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (submitFailure !== null) {
      failureRef.current?.focus();
    }
  }, [submitFailure]);

  /** The model picker's source for the current draft: the list read FOR this draft, otherwise the typed arm
   *  with the provider's reason. */
  const modelSourceFor = (
    provider: ProviderDef,
    values: Pick<AddConnectionFormValues, "baseUrl" | "headers" | "key" | "credentialId" | "serverType" | "protocols">,
  ): ModelCatalogSource => {
    if (
      values.credentialId !== null &&
      held === null &&
      !credentials.some((row) => row.id === values.credentialId && row.provider === provider.id && row.revokedAt === null)
    ) {
      return { status: "unlisted", reason: SAVED_KEY_UNAVAILABLE };
    }
    if (listsInDialog(provider) && listing !== null && listing.forDraft === listingKeyFor(provider, values)) {
      return listing.source;
    }
    return { status: "unlisted", reason: draftModelReason(provider) };
  };

  /** A provider whose list needs nothing from the user (`listsOnPick`), read the moment it is picked. A late answer
   *  never replaces the listing of a draft picked after it. */
  const listOnPick = (provider: ProviderDef): void => {
    const forDraft = listingKeyFor(provider, { baseUrl: "", headers: "", key: "", credentialId: null });
    const answer = (source: ModelCatalogSource): void =>
      setListing((current) => (current === null || current.forDraft === forDraft ? { forDraft, source, ...NO_DETECTION } : current));
    const retry = (): void => listOnPick(provider);
    setListing({ forDraft, source: { status: "loading" }, ...NO_DETECTION });
    void draftModels
      .mutateAsync({ providerId: provider.id })
      .then((result): void => answer(modelListSource(result, retry)))
      .catch((err: unknown): void => answer(failedCatalogSource(err, retry)));
  };

  /** A refusal of the Server URL itself goes on that field, where it is fixed; editing the URL clears it. A
   *  private host this deployment does not admit is also offered to the owner to admit, under the field. `asked` is the
   *  address the refused request named: a refusal for an address the draft has left says nothing about the one it holds now,
   *  for the detection read, List models and the save alike. */
  const markUrlRefused = (err: unknown, asked: string): void => {
    if (form.state.values.baseUrl.trim() !== asked) {
      return;
    }
    form.setFieldMeta("baseUrl", (prev) => ({ ...prev, isTouched: true, errorMap: { ...prev.errorMap, onServer: errorMessage(err) } }));
    setRefusedAuthority(trpcErrorReason(err) === CONNECTION_OP_CODES.baseUrlRefused ? endpointAuthorityOf(form.state.values.baseUrl.trim()) : null);
  };
  /** A refusal of one field goes on that field, where it is fixed; editing the field clears it (`useAddConnectionForm`). */
  const placeRefusal = (refusal: ConnectionFieldRefusal | null): void => {
    // The add form states no routes, so a route refusal is said in the footer with the row's.
    if (refusal === null || refusal.target === "connection" || refusal.target === "route") {
      return;
    }
    form.setFieldMeta(FORM_FIELD_OF_TARGET[refusal.target], (prev) => ({ ...prev, isTouched: true, errorMap: { ...prev.errorMap, onServer: refusal.copy } }));
  };
  const clearUrlRefusal = (): void => {
    form.setFieldMeta("baseUrl", (prev) => ({ ...prev, errorMap: { ...prev.errorMap, onServer: undefined } }));
    setRefusedAuthority(null);
  };
  /** The owner admitted the host: the refusal and the failure statement describe a server answer that no longer holds. */
  const onAdmitted = (): void => {
    clearUrlRefusal();
    setSubmitFailure(null);
  };

  /** The credential for this submit: the row an earlier attempt already minted, else a fresh mint of the
   *  pasted key (with the connection's label, §5.3a Essential tier), else none. */
  const credentialFor = async (provider: ProviderDef, values: AddConnectionFormValues): Promise<CredentialView | null> => {
    if (held !== null) {
      return held.credential;
    }
    if (values.credentialId !== null) {
      const selected = credentials.find((row) => row.id === values.credentialId && row.provider === provider.id && row.revokedAt === null);
      if (selected === undefined) {
        throw new Error(SAVED_KEY_UNAVAILABLE);
      }
      return selected;
    }
    const key = values.key.trim();
    if (key === "" || !acceptsKey(provider)) {
      return null;
    }
    const label = values.label.trim();
    // Whatever the mint's outcome, its retained variables (the plaintext key) are dropped — `clearError` is the
    // mutation's `reset`. A failed mint leaves the key in the form field alone, for the user to correct.
    const credential = await addCredential.mutateAsync({ provider: provider.id, key, ...(label !== "" ? { label } : {}) }).finally(addCredential.clearError);
    // From here the dialog holds the ROW, never the secret: the form field is emptied, and an endpoint listing
    // taken for the keyed draft is re-keyed to the emptied field so the retry still judges against that list.
    const mintedDraft = listingKeyFor(provider, values);
    setListing((current) =>
      current !== null && current.forDraft === mintedDraft
        ? {
            ...current,
            forDraft: listingKeyFor(provider, {
              baseUrl: values.baseUrl,
              headers: values.headers,
              key: "",
              credentialId: credential.id,
              serverType: values.serverType,
              protocols: values.protocols,
            }),
          }
        : current,
    );
    form.setFieldValue("key", "");
    form.setFieldValue("keyHeld", true);
    form.setFieldValue("credentialId", credential.id);
    setHeld({ credential, name: label === "" ? null : credential.label });
    return credential;
  };

  // A refused Server URL says the case that applies once the provider is known: an own server needs one, a hosted provider takes none.
  const refusalOf = (error: unknown, providerId: AddConnectionFormValues["providerId"]): ReturnType<typeof connectionFieldRefusalOf> => {
    const refused = providerOf(providerId);
    return connectionFieldRefusalOf(error, refused === undefined ? undefined : { ownServer: needsBaseUrl(refused) });
  };

  /** The footer's reason: a refusal the form says under its own control names only the reason, the step being there. */
  const footerReasonOf = (error: unknown, providerId: AddConnectionFormValues["providerId"]): string => {
    const refusal = refusalOf(error, providerId);
    const refused = providerOf(providerId);
    const onControl = refusal !== null && refused !== undefined && formHoldsRefusalTarget(refusal.target, refused);
    return refusalClauseOf(refusal, onControl) ?? errorMessage(error);
  };

  const save = async (values: AddConnectionFormValues): Promise<AddConnectionFormValues> => {
    const provider = providerOf(values.providerId);
    if (provider === undefined) {
      return values;
    }
    setSubmitFailure(null);
    // Read before the mint: the mint clears the key, which is half of the endpoint listing's draft key.
    const source = modelSourceFor(provider, values);
    // A key the provider refused is neither minted nor saved under a connection: its first turn would fail. Nothing
    // cites a deliberate save on a refused key, so the dialog asks for a new one instead.
    if (source.status === "failed" && source.keyRefused === true) {
      throw new Error(KEY_REFUSED_SAVE_REASON);
    }
    const modelCheck = modelCheckOf(source, values.model);
    const credential = await credentialFor(provider, values);
    let created: ConnectionView;
    try {
      created = await createConnection.mutateAsync(
        connectionInput({ provider, values, credentialId: credential?.id ?? null, modelCheck, purpose, serverTypePicked: serverTypePicked.current }),
      );
      checkSignIn(provider, created);
    } catch (err) {
      const reason = trpcErrorReason(err);
      if (reason !== null && URL_REFUSAL_CODES.has(reason)) {
        markUrlRefused(err, values.baseUrl.trim());
      }
      placeRefusal(refusalOf(err, values.providerId));
      throw err;
    }
    // Recent holds models a connection was SAVED with, from the list; a pick alone never reorders the list.
    if (modelCheck === "listed") {
      pushRecentModel(provider.id, values.model.trim());
    }
    onSaved(created);
    return values;
  };

  const { form } = useAddConnectionForm({ mountKey: "add-connection", serverValues: undefined, save });
  const formId = useId();
  const submitDraft = (): void => {
    form.handleSubmit().catch((err: unknown) => setSubmitFailure({ error: err, values: form.state.values }));
  };

  return (
    <form.AppForm>
      <form
        aria-label={ADD_DIALOG_COPY.add.title}
        id={formId}
        onSubmit={(event): void => {
          event.preventDefault();
          event.stopPropagation();
          submitDraft();
        }}
      >
        <Stack gap="block">
          <form.AppField
            name="providerId"
            // The validator reads the auth KIND off the values (module scope, no registry in reach): derive it here.
            listeners={{
              onChange: ({ value }): void => {
                const provider = providerOf(value);
                form.setFieldValue("auth", provider?.auth ?? "");
                // A key or URL typed for one provider is never carried to the next: it would be saved under, and
                // sent to, a vendor it was not meant for.
                form.resetField("key");
                form.resetField("baseUrl");
                form.resetField("headers");
                form.resetField("credentialId");
                form.resetField("model");
                form.resetField("api");
                form.resetField("serverType");
                serverTypePicked.current = false;
                form.setFieldValue("protocols", provider === undefined ? ADD_CONNECTION_DEFAULTS.protocols : protocolTicksOf(provider));
                setListing(null);
                if (provider !== undefined && listsOnPick(provider)) {
                  listOnPick(provider);
                }
              },
            }}
          >
            {(field): ReactElement => (
              <field.SelectField label={CONNECTION_PROVIDER_FIELD_NAME} items={pickerItems} placeholder="Pick a provider" disabled={held !== null} />
            )}
          </form.AppField>

          <form.Subscribe selector={(state): AddConnectionFormValues => state.values}>
            {(values): ReactElement | null => {
              const provider = providerOf(values.providerId);
              return provider === undefined ? null : (
                <ProviderFields
                  form={form}
                  credentials={credentials}
                  provider={provider}
                  keyStorage={keyStorage}
                  trpc={trpc}
                  invalidation={invalidation}
                  held={held}
                  modelSource={modelSourceFor(provider, values)}
                  detection={{ proxy: listing?.proxy === true, modelNotLoaded: listing?.modelNotLoaded === true }}
                  onServerTypePicked={(): void => {
                    serverTypePicked.current = true;
                  }}
                  onListing={(answer): void => {
                    const current = form.state.values;
                    const currentProvider = providerOf(current.providerId);
                    if (currentProvider === undefined || answer.forDraft !== listingKeyFor(currentProvider, current)) {
                      return;
                    }
                    // The server the list's URL answered as sets "What is it?" unless the user chose it; the answer is
                    // then about the draft as it now stands, which the new type's key names.
                    const preselect = detectedServerPreselect(currentProvider, current, answer.detectedServer, serverTypePicked.current);
                    if (preselect === null) {
                      setListing(answer);
                      return;
                    }
                    form.setFieldValue("serverType", preselect.serverType, { dontRunListeners: true });
                    form.setFieldValue("protocols", preselect.protocols);
                    setListing({ ...answer, forDraft: listingKeyFor(currentProvider, { ...current, ...preselect }) });
                  }}
                  onUrlRefusal={markUrlRefused}
                  onUrlEdited={clearUrlRefusal}
                  refusedAuthority={refusedAuthority}
                  onAdmitted={onAdmitted}
                  backgroundNote={purpose === "utility" ? UTILITY_BACKGROUND_NOTE : null}
                />
              );
            }}
          </form.Subscribe>

          <Text voice="gloss">Stored securely on this deployment; the key is sent only to the provider you chose.</Text>

          <form.Subscribe selector={(state): AddConnectionFormValues => state.values}>
            {(values): ReactElement | null =>
              submitFailure === null || !sameFormValues(values, submitFailure.values) ? null : (
                <AddConnectionFailure
                  ref={failureRef}
                  sentence={submitFailureSentence({
                    heldKeyLabel: held === null ? undefined : held.name,
                    // A refusal the form placed on its field is said there with its step; the footer names only what was refused.
                    reason: footerReasonOf(submitFailure.error, submitFailure.values.providerId),
                  })}
                />
              )
            }
          </form.Subscribe>
        </Stack>
      </form>
      <form.Subscribe
        selector={(state): readonly [ProviderId | "", boolean, boolean] => [state.values.providerId, state.canSubmit, state.isSubmitting] as const}
      >
        {([providerId, canSubmit, isSubmitting]): ReactElement | null => {
          const provider = providerOf(providerId);
          // A blocked pick's notice carries its own Close; this footer would only repeat it.
          return provider !== undefined && keyStorageBlocks(provider, keyStorage) ? null : (
            <CommitFooter
              exit={onCancel === undefined ? "cancel" : { back: onCancel }}
              formId={formId}
              submit={{ label: CONNECTION_FORM_COPY.submit, onSubmit: submitDraft, disabled: providerId === "" || !canSubmit, loading: isSubmitting }}
            />
          );
        }}
      </form.Subscribe>
    </form.AppForm>
  );
}
