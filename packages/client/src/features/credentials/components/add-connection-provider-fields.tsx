// The provider-dependent fields of "Add a connection" — URL and/or key, the model picker, the protocol pin
// only when the server answers more than one protocol, label and the background switch — apart from
// add-connection-dialog.tsx, which composes this. An own server asks four things at the top level (URL, "What is it?",
// key, model); its headers, protocols, pin, label and background switch wait under the collapsed More.

import type { CredentialView } from "@orb/contracts/credentials";
import type { ProviderDef } from "@orb/contracts/inference";
import { exampleBaseUrl, providerDisplayLabel } from "@orb/contracts/inference";
import { Button } from "@orb/ui/button";
import { DialogClose } from "@orb/ui/dialog";
import { EmptyState } from "@orb/ui/empty-state";
import { Icon, LockOpen } from "@orb/ui/icons";
import { Select } from "@orb/ui/select";
import { Text } from "@orb/ui/text";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { ReactElement } from "react";
import { useEffect, useId, useRef, useState } from "react";
import type { Invalidation, Trpc } from "#data";
import { touchedFieldError } from "#forms/editor";
import { connectionHost, DIALOG_VERBS } from "#lib";
import type { useAddConnectionForm } from "../hooks/use-add-connection-form.ts";
import type { AddConnectionFormValues, ProtocolTicks } from "../lib/add-connection-form-model.ts";
import {
  acceptsKey,
  CONNECTION_FORM_COPY,
  isClaudeSubscription,
  KEY_STORAGE_OFF_COPY,
  keyStorageBlocks,
  listedOwnServer,
  listsUnderDraft,
  modelIdExample,
  namesLoopback,
  needsBaseUrl,
  needsKey,
  pinnableApis,
  protocolPinItems,
  SAVED_KEY_UNAVAILABLE,
  savedKeyName,
} from "../lib/add-connection-form-model.ts";
import {
  API_KEY_FIELD_NAME,
  API_KEY_OPTIONAL_FIELD_NAME,
  CONNECTION_HEADERS_FIELD_NAME,
  CONNECTION_LABEL_FIELD_NAME,
  keyRefusedNotice,
  keyUncheckedNotice,
  OWN_SERVER_COPY,
  PROTOCOL_PIN_FIELD_NAME,
  SAVED_KEY_FIELD_NAME,
  SETUP_TOKEN_FIELD_NAME,
} from "../lib/credentials-names.ts";
import { typedModelAllowed } from "../lib/model-picker-model.ts";
import { OwnServerMore, ServerTypeField } from "./add-connection-own-server.tsx";
import { ClaudeSubscriptionNotice } from "./claude-subscription-notice.tsx";
import { AdmitPrivateHost } from "./connection-reachability.tsx";
import type { DraftListing } from "./draft-models-check.tsx";
import { DraftModelsCheck } from "./draft-models-check.tsx";
import type { ModelPickerProps } from "./model-picker.tsx";
import { ModelPicker } from "./model-picker.tsx";
import { SetupTokenCommand } from "./setup-token-command.tsx";

type ModelCatalogSource = ModelPickerProps["source"];
type AddConnectionForm = ReturnType<typeof useAddConnectionForm>["form"];
const UNNAMED_KEY_LABEL = "Unnamed key";

/** The key this dialog minted, and its name as the user gave it: `null` when the label was left blank, even
 *  though the server then files the row under a default label. */
export interface HeldKey {
  readonly credential: inferOutput<Trpc["credentials"]["add"]>;
  readonly name: string | null;
}

export interface ProviderFieldsProps {
  readonly credentials: readonly CredentialView[];
  readonly form: AddConnectionForm;
  readonly provider: ProviderDef;
  /** The deployment can store a secret (`credentials.storageStatus`). */
  readonly keyStorage: boolean;
  readonly trpc: Trpc;
  readonly invalidation: Invalidation;
  readonly held: HeldKey | null;
  readonly modelSource: ModelCatalogSource;
  readonly onListing: (listing: DraftListing) => void;
  /** The user chose "What is it?": the dialog stops replacing it with a detected server. */
  readonly onServerTypePicked: () => void;
  /** What the draft's last list said about the server behind the URL: a model proxy is asked again for each model picked, and says when the model is not loaded. */
  readonly detection: { readonly proxy: boolean; readonly modelNotLoaded: boolean };
  /** The server refused the Server URL (the caught error, whose reason says why). */
  readonly onUrlRefusal: (err: unknown) => void;
  readonly onUrlEdited: () => void;
  /** The endpoint authority the server refused as a private address this deployment does not admit, or `null`. */
  readonly refusedAuthority: string | null;
  readonly onAdmitted: () => void;
  /** Stated in place of the background switch when the form's purpose already decides it (`null` = the switch). */
  readonly backgroundNote: string | null;
}

/** The model to ask the server about again: only behind a model proxy, and only one the list holds. */
function proxiedPick(detection: { readonly proxy: boolean }, source: ModelCatalogSource, model: string): string | null {
  return detection.proxy ? listedModelOf(source, model) : null;
}

function ModelNotLoadedNote({ shown }: { readonly shown: boolean }): ReactElement | null {
  return shown ? (
    <Text data-slot="add-connection-model-not-loaded" voice="gloss">
      {OWN_SERVER_COPY.modelNotLoaded}
    </Text>
  ) : null;
}

/** The model the user picked from the draft's list, or `null` while none is: typed text the list does not hold is not a pick. */
function listedModelOf(source: ModelCatalogSource, model: string): string | null {
  return source.status === "listed" && source.models.some((entry) => entry.id === model) ? model : null;
}

/** The fields that depend on the PICKED provider's auth kind: URL and/or key, the model, the api control only
 *  when the row lists more than one, label and the background switch. */
export function ProviderFields({
  form,
  credentials,
  provider,
  keyStorage,
  trpc,
  invalidation,
  held,
  modelSource,
  onListing,
  onServerTypePicked,
  detection,
  onUrlRefusal,
  onUrlEdited,
  refusedAuthority,
  onAdmitted,
  backgroundNote,
}: ProviderFieldsProps): ReactElement {
  const liveKey = form.state.values.key;
  // The key a hosted list is read under is the one the user committed: a paste (a change of more than a
  // character at once, which a keystroke never is, and an autofill is) or leaving the field. One being typed is
  // not read, and a committed key the field no longer holds is not the draft.
  const [committedKey, setCommittedKey] = useState("");
  const [seenKey, setSeenKey] = useState(liveKey);
  if (liveKey !== seenKey) {
    setSeenKey(liveKey);
    if (liveKey.length - seenKey.length > 1) {
      setCommittedKey(liveKey);
    }
  }
  if (keyStorageBlocks(provider, keyStorage)) {
    return (
      <EmptyState
        action={<DialogClose render={<Button variant="outline">{DIALOG_VERBS.close}</Button>} />}
        description={KEY_STORAGE_OFF_COPY.description}
        icon={<Icon icon={LockOpen} size="md" />}
        title={KEY_STORAGE_OFF_COPY.title}
      />
    );
  }
  return (
    <>
      {needsBaseUrl(provider) ? (
        <form.AppField name="baseUrl" listeners={{ onChange: onUrlEdited }}>
          {(field): ReactElement => (
            <field.TextField
              label="Server URL"
              description={`Your server's base URL. Ollama usually listens on port 11434, LM Studio on 1234, vLLM on 8000. We add /v1 unless the URL already names a version, like /v1 or /v4.`}
              placeholder={exampleBaseUrl(provider.id) ?? "http://host:port"}
              autoComplete="off"
            />
          )}
        </form.AppField>
      ) : null}
      {needsBaseUrl(provider) ? (
        <form.Subscribe selector={(state): string => state.values.baseUrl}>
          {(baseUrl): ReactElement | null =>
            namesLoopback(baseUrl) ? (
              <Text data-slot="add-connection-loopback-note" cap="prose" prose={true} voice="gloss">
                127.0.0.1 and localhost mean the machine Orbweaver runs on. If Orbweaver runs in Docker, that is the container, not your computer: use
                host.docker.internal or your computer's network address instead.
              </Text>
            ) : null
          }
        </form.Subscribe>
      ) : null}
      {needsBaseUrl(provider) ? <ServerTypeField form={form} onPicked={onServerTypePicked} provider={provider} /> : null}
      {needsBaseUrl(provider) && refusedAuthority !== null ? (
        <AdmitPrivateHost authority={refusedAuthority} invalidation={invalidation} onAdmitted={onAdmitted} trpc={trpc} />
      ) : null}
      {isClaudeSubscription(provider) ? <ClaudeSubscriptionNotice /> : null}
      {provider.auth === "oauthToken" && held === null ? <SetupTokenCommand /> : null}
      <KeyField
        form={form}
        credentials={credentials}
        provider={provider}
        held={held}
        keyStorage={keyStorage}
        onKeyLeft={setCommittedKey}
        verdict={keyVerdictOf(modelSource, listOwnerOf(provider, form.state.values.baseUrl))}
      />
      {listsUnderDraft(provider) ? (
        <form.Subscribe
          selector={(state): Pick<AddConnectionFormValues, "baseUrl" | "headers" | "key" | "credentialId" | "serverType" | "protocols" | "model"> => ({
            baseUrl: state.values.baseUrl,
            headers: state.values.headers,
            key: state.values.key,
            credentialId: state.values.credentialId,
            serverType: state.values.serverType,
            protocols: state.values.protocols,
            model: state.values.model,
          })}
        >
          {(draft): ReactElement => (
            <DraftModelsCheck
              providerId={provider.id}
              baseUrl={needsBaseUrl(provider) ? draft.baseUrl : null}
              headers={draft.headers}
              credentialUnavailable={
                draft.credentialId !== null &&
                held === null &&
                !credentials.some((row) => row.id === draft.credentialId && row.provider === provider.id && row.revokedAt === null)
              }
              heldCredentialId={
                draft.credentialId !== null &&
                credentials.some((row) => row.id === draft.credentialId && row.provider === provider.id && row.revokedAt === null)
                  ? draft.credentialId
                  : (held?.credential.id ?? null)
              }
              invalidation={invalidation}
              keyValue={needsBaseUrl(provider) || draft.key.trim() === committedKey.trim() ? draft.key : ""}
              listsOnInput={held === null}
              onListing={onListing}
              onUrlRefusal={onUrlRefusal}
              pickedModel={proxiedPick(detection, modelSource, draft.model)}
              ownServer={listedOwnServer(provider, draft)}
              trpc={trpc}
            />
          )}
        </form.Subscribe>
      ) : null}
      <form.AppField name="model">
        {(field): ReactElement => (
          <ModelPicker
            error={touchedFieldError(field.state.meta)}
            listOwner={listOwnerOf(provider, form.state.values.baseUrl)}
            onValueChange={field.handleChange}
            placeholder={modelIdExample(provider)}
            recentKey={provider.id}
            source={modelSource}
            typedAllowed={typedModelAllowed(provider)}
            value={field.state.value}
          />
        )}
      </form.AppField>
      <ModelNotLoadedNote shown={detection.modelNotLoaded} />
      {needsBaseUrl(provider) ? (
        <OwnServerMore form={form}>
          <form.AppField name="headers">
            {(field): ReactElement => (
              <field.TextareaField label={CONNECTION_HEADERS_FIELD_NAME} hint={CONNECTION_FORM_COPY.headersHint} placeholder="X-Api-Version: 2" rows={2} />
            )}
          </form.AppField>
          <LaterFields backgroundNote={backgroundNote} form={form} provider={provider} />
        </OwnServerMore>
      ) : (
        <LaterFields backgroundNote={backgroundNote} form={form} provider={provider} />
      )}
    </>
  );
}

/** The fields a draft rarely needs on its first save: the protocol pin, the label and the background switch. */
function LaterFields({
  form,
  provider,
  backgroundNote,
}: {
  readonly form: AddConnectionForm;
  readonly provider: ProviderDef;
  readonly backgroundNote: string | null;
}): ReactElement {
  const providerLabel = providerDisplayLabel(provider);
  return (
    <>
      {/* The pin offers what the server answers: the protocols ticked under More on an endpoint row. */}
      <form.Subscribe selector={(state): ProtocolTicks => state.values.protocols}>
        {(protocols): ReactElement | null => {
          const apis = pinnableApis(provider, protocols);
          return apis.length > 1 ? (
            <form.AppField name="api">
              {(field): ReactElement => <field.SelectField label={PROTOCOL_PIN_FIELD_NAME} items={protocolPinItems(apis)} />}
            </form.AppField>
          ) : null;
        }}
      </form.Subscribe>
      <form.AppField name="label">
        {(field): ReactElement => (
          <field.TextField label={CONNECTION_LABEL_FIELD_NAME} hint={CONNECTION_FORM_COPY.labelHint} placeholder={`${providerLabel} · …`} autoComplete="off" />
        )}
      </form.AppField>
      {backgroundNote === null ? (
        <form.AppField name="allowBackground">
          {(field): ReactElement => <field.SwitchField label={CONNECTION_FORM_COPY.backgroundLabel} description={CONNECTION_FORM_COPY.backgroundDescription} />}
        </form.AppField>
      ) : (
        <Text data-slot="add-connection-background-note" cap="prose" prose={true} voice="gloss">
          {backgroundNote}
        </Text>
      )}
    </>
  );
}

/** What the provider said about the draft key, from the list read under it: refused, or no verdict from its key
 *  check. A refusal marks the key field invalid; neither says anything about the model list. */
interface KeyVerdict {
  readonly refused: boolean;
  readonly notice: string;
}

function keyVerdictOf(source: ModelCatalogSource, listOwner: string): KeyVerdict | null {
  if (source.status === "failed" && source.keyRefused === true) {
    return { refused: true, notice: keyRefusedNotice(listOwner) };
  }
  return source.status === "listed" && source.keyUnchecked === true ? { refused: false, notice: keyUncheckedNotice(listOwner) } : null;
}

/** The key step: the paste field, or — once this dialog saved the key — a line naming the saved row. */
function KeyField({
  form,
  credentials,
  provider,
  held,
  keyStorage,
  onKeyLeft,
  verdict,
}: {
  readonly form: AddConnectionForm;
  readonly credentials: readonly CredentialView[];
  readonly provider: ProviderDef;
  readonly held: HeldKey | null;
  readonly keyStorage: boolean;
  /** The key field was left: the key it held then. */
  readonly onKeyLeft: (key: string) => void;
  readonly verdict: KeyVerdict | null;
}): ReactElement | null {
  const unavailableId = useId();
  const verdictId = useId();
  const keyInput = useRef<HTMLInputElement>(null);
  const [lastChoice, setLastChoice] = useState<CredentialView | null>(null);
  const refused = verdict?.refused === true;
  // Focus moves to the refused key once per refusal; the input's description then reads the notice out, so the
  // notice itself is no live region and is announced once.
  useEffect(() => {
    if (refused) {
      keyInput.current?.focus();
    }
  }, [refused]);
  if (held !== null) {
    return (
      <Text data-slot="add-connection-key-held" cap="prose" prose={true} voice="gloss">
        {savedKeyName(held.name)}. It won't be shown again.
      </Text>
    );
  }
  if (!acceptsKey(provider)) {
    return null;
  }
  if (!keyStorage) {
    return (
      <Text data-slot="add-connection-keyless-note" cap="prose" prose={true} voice="gloss">
        {KEY_STORAGE_OFF_COPY.keylessNote}
      </Text>
    );
  }
  const available = credentials.filter((row) => row.provider === provider.id && row.revokedAt === null);
  return (
    <>
      <form.AppField name="credentialId">
        {(field): ReactElement => {
          const credentialId = field.state.value;
          const unavailable = credentialId !== null && !available.some((row) => row.id === credentialId);
          const unavailableLabel = unavailableKeyLabel(chosenKeyMetadata(credentials, lastChoice, provider, credentialId));
          return (
            <>
              {available.length > 0 || unavailable ? (
                <Select
                  label={SAVED_KEY_FIELD_NAME}
                  aria-label={SAVED_KEY_FIELD_NAME}
                  placeholder="Paste a new key"
                  value={field.state.value}
                  {...(unavailable ? { "aria-describedby": unavailableId } : {})}
                  onValueChange={(id, details): void => {
                    // The vendor's implicit no-choice reset is not the explicit "Paste a new key" option.
                    if (id === null) {
                      details.cancel();
                      return;
                    }
                    const selected = available.find((row) => row.id === id);
                    if (id !== "" && selected === undefined) {
                      return;
                    }
                    form.resetField("key");
                    form.resetField("model");
                    setLastChoice(selected ?? null);
                    field.handleChange(selected?.id ?? null);
                  }}
                  items={[
                    { label: "Paste a new key", value: "" },
                    ...available.map((row) => ({ label: row.label ?? UNNAMED_KEY_LABEL, value: row.id })),
                    ...(unavailable ? [{ label: unavailableLabel, value: credentialId, disabled: true, description: SAVED_KEY_UNAVAILABLE }] : []),
                  ]}
                />
              ) : null}
              {unavailable ? (
                <Text id={unavailableId} role="status" voice="gloss">
                  {SAVED_KEY_UNAVAILABLE}
                </Text>
              ) : null}
              <CredentialRefusal error={touchedFieldError(field.state.meta)} />
            </>
          );
        }}
      </form.AppField>
      <form.Subscribe selector={(state): CredentialView["id"] | null => state.values.credentialId}>
        {(credentialId): ReactElement | null =>
          credentialId !== null ? null : (
            <form.AppField name="key" listeners={{ onBlur: ({ value }): void => onKeyLeft(value) }}>
              {(field): ReactElement => (
                <field.TextField
                  label={keyLabel(provider)}
                  placeholder={provider.auth === "oauthToken" ? "Paste the token" : "Paste your API key"}
                  type="password"
                  revealable={true}
                  autoComplete="off"
                  inputRef={keyInput}
                  {...(verdict === null ? {} : { describedBy: verdictId, invalid: verdict.refused })}
                />
              )}
            </form.AppField>
          )
        }
      </form.Subscribe>
      {verdict === null ? null : (
        <Text id={verdictId} data-slot="add-connection-key-verdict" tone="warning" cap="prose" prose={true} voice="gloss">
          {verdict.notice}
        </Text>
      )}
    </>
  );
}

/** The server's refusal of the chosen saved key, said under the choice that holds the fix. */
function CredentialRefusal({ error }: { readonly error: string | null }): ReactElement | null {
  return error === null ? null : (
    <Text role="alert" tone="destructive" voice="gloss">
      {error}
    </Text>
  );
}

/** The saved key the form holds a choice of, read from the live list or, once it left the list, from the last choice made. */
function chosenKeyMetadata(
  credentials: readonly CredentialView[],
  lastChoice: CredentialView | null,
  provider: ProviderDef,
  credentialId: CredentialView["id"] | null,
): CredentialView | null {
  return (
    credentials.find((row) => row.id === credentialId && row.provider === provider.id) ??
    (lastChoice?.id === credentialId && lastChoice.provider === provider.id ? lastChoice : null)
  );
}

function unavailableKeyLabel(selected: CredentialView | null): string {
  return selected === null ? "Unavailable saved key" : `${selected.label ?? UNNAMED_KEY_LABEL}: unavailable`;
}

function keyLabel(provider: ProviderDef): string {
  if (provider.auth === "oauthToken") {
    return SETUP_TOKEN_FIELD_NAME;
  }
  return needsKey(provider) ? API_KEY_FIELD_NAME : API_KEY_OPTIONAL_FIELD_NAME;
}

/** Whose list the picker reads, in the user's words: an endpoint's host once a URL is typed, else the
 *  provider's label. */
function listOwnerOf(provider: ProviderDef, baseUrl: string): string {
  return (needsBaseUrl(provider) ? connectionHost(baseUrl.trim() === "" ? null : baseUrl.trim()) : null) ?? providerDisplayLabel(provider);
}
