// The add dialog's model-list read for a draft that lists under what the user supplies (§7.4): an endpoint's
// SERVER-SIDE `GET <baseUrl>/v1/models` (a browser cannot reach a user's loopback box), on "List models"; or a
// hosted provider's list under its key, read by itself once the key is committed (pasted, or its field left) or a
// saved key is chosen. Both go through `connection.draftCatalogModels`, a POST, under the draft's provider.
// Advisory — it never blocks submit; its answer feeds the model picker, and an empty or failed list is the
// picker's typed arm with its reason and a retry.
//
// THE DRAFT'S KEY RIDES THE DIAL. Before the key is saved it is the pasted draft; after a partial failure the
// dialog holds the saved row instead, so a re-list names that row by id rather than dialing without the key
// the server needs (a 401 that would read as "the server has no models"). Once the answer lands, the mutation's
// retained variables (which carry the key) are dropped.
//
// A PARTIAL DRAFT IS NOT READ: an endpoint lists only on the press, because a half-typed address would dial (and
// be refused) per keystroke, and a hosted key the user is still typing is never sent, because a prefix of a secret
// is a secret. The caller hands this the key it has committed. A dialog holding a key it already minted keeps its
// listing and reads nothing further.
//
// THE ENDPOINT BUTTON STAYS FOCUSABLE WHILE PENDING (`loading`, which renders `aria-disabled`): a natively disabled
// button drops focus to the document, and the picker then takes the caret when the list lands.

import type { DeclaredCapability, ModelListing, ProviderDef, ProviderId } from "@orb/contracts/inference";
import type { UserCredentialId } from "@orb/kit/ids";
import { Button } from "@orb/ui/button";
import { Row } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef } from "react";
import type { Invalidation, Trpc } from "#data";
import { trpcErrorReason } from "#lib";
import { useDraftCatalogModels } from "../hooks/use-connections-mutations.ts";
import { draftKeyOf, NO_DETECTION, URL_REFUSAL_CODES } from "../lib/add-connection-form-model.ts";
import { LIST_MODELS_NAME, LIST_MODELS_NEEDS_URL } from "../lib/credentials-names.ts";
import { failedCatalogSource, modelListSource } from "../lib/model-picker-model.ts";
import { parseHeaders } from "../lib/pasted-fields.ts";
import type { ModelPickerProps } from "./model-picker.tsx";

/** One draft's model-list answer, and the draft (`draftKeyOf`) it is an answer about. */
export interface DraftListing {
  readonly forDraft: string;
  readonly source: ModelPickerProps["source"];
  /** The built-in local server the list's URL identified as; `null` while loading, on a failed list, and for a server that is none of them. */
  readonly detectedServer: ProviderId | null;
  /** The URL is a model proxy, whose server is a per-model fact: only then does picking a model ask again. */
  readonly proxy: boolean;
  /** The proxy has not loaded the picked model, so no server was named for it. */
  readonly modelNotLoaded: boolean;
}

export interface DraftModelsCheckProps {
  readonly trpc: Trpc;
  readonly invalidation: Invalidation;
  readonly providerId: ProviderDef["id"];
  /** The endpoint's typed server URL; `null` for a hosted provider, which fixes its own. */
  readonly baseUrl: string | null;
  /** The endpoint's extra request headers as `Name: value` lines: a server that wants one answers a list without it with a refusal. */
  readonly headers: string;
  /** The key to read under: an endpoint's typed bearer, or the hosted key the user committed (`""` while one is being typed). */
  readonly keyValue: string;
  readonly credentialUnavailable?: boolean;
  /** The selected saved key, or the key this dialog minted before a failed connection write. */
  readonly heldCredentialId: UserCredentialId | null;
  /** Whether a hosted draft lists by itself as its key changes: off once the dialog holds a minted key, whose listing it keeps. */
  readonly listsOnInput: boolean;
  readonly onListing: (listing: DraftListing) => void;
  /** The model the user picked from this draft's list, `null` until one is: behind a model proxy the server is the model's, so
   *  the pick re-asks which server the draft names. */
  readonly pickedModel: string | null;
  /** A refusal of the URL itself (the caught error) — the dialog puts it on the Server URL field. */
  readonly onUrlRefusal: (err: unknown) => void;
  /** The protocols the endpoint answers and the server type picked, when the draft states them: the list is read through
   *  the reader the leading protocol names, as the saved connection's is. */
  readonly ownServer: Pick<DeclaredCapability, "ownRoutes" | "serverType"> | undefined;
}

/** The detection fields of a list answer: none for a failed list. */
function detectionOf(
  result: { readonly listed: boolean } & Partial<Pick<Extract<ModelListing, { listed: true }>, "detectedServer" | "proxy" | "modelNotLoaded">>,
): Pick<DraftListing, "detectedServer" | "proxy" | "modelNotLoaded"> {
  return result.listed
    ? { detectedServer: result.detectedServer ?? null, proxy: result.proxy === true, modelNotLoaded: result.modelNotLoaded === true }
    : NO_DETECTION;
}

/** What authenticates the dial: a pasted draft key, a saved credential id, or nothing. */
function dialAuth(
  keyValue: string,
  heldCredentialId: UserCredentialId | null,
): { readonly key: string; readonly credentialId?: never } | { readonly key?: never; readonly credentialId?: UserCredentialId } {
  const key = keyValue.trim();
  if (key !== "") {
    return { key };
  }
  return heldCredentialId === null ? {} : { credentialId: heldCredentialId };
}

export function DraftModelsCheck({
  trpc,
  invalidation,
  providerId,
  baseUrl,
  headers,
  keyValue,
  credentialUnavailable = false,
  heldCredentialId,
  listsOnInput,
  onListing,
  onUrlRefusal,
  ownServer,
  pickedModel,
}: DraftModelsCheckProps): ReactElement | null {
  const list = useDraftCatalogModels({ trpc, invalidation, failureShownInline: "the connection form's address refusal line" });
  const auth = dialAuth(keyValue, heldCredentialId);
  // An endpoint needs its URL (its key is optional); a hosted list needs the key it is read under.
  const ready = !credentialUnavailable && (baseUrl === null ? Object.keys(auth).length > 0 : baseUrl.trim() !== "");

  const needsUrlId = useId();
  const forDraft = draftKeyOf({ providerId, baseUrl: baseUrl ?? "", headers, key: keyValue, credentialId: heldCredentialId, ownServer });
  const named = parseHeaders(headers);
  // What a read's answer or refusal is about: the address, headers and key. Not the server type the draft holds, which an
  // answer can itself set.
  const addressKey = draftKeyOf({ providerId, baseUrl: baseUrl ?? "", headers, key: keyValue, credentialId: heldCredentialId, ownServer: undefined });
  // A detection answer is also about the model picked.
  const detectKey = `${addressKey}|${pickedModel ?? ""}`;

  /** Reads the list for the draft `draft` names (`draftKeyOf`): the answer is filed under it. */
  const runCheck = (draft: string): void => {
    if (!ready) {
      return;
    }
    const retry = (): void => runCheck(draft);
    const asked = addressKey;
    onListing({ forDraft: draft, source: { status: "loading" }, ...NO_DETECTION });
    void list
      .mutateAsync({
        providerId,
        ...(baseUrl === null ? {} : { baseUrl: baseUrl.trim() }),
        ...(Object.keys(named).length === 0 ? {} : { headers: named }),
        ...(ownServer === undefined ? {} : { declared: ownServer }),
        ...auth,
      })
      .then((result): void => onListing({ forDraft: draft, source: modelListSource(result, retry), ...detectionOf(result) }))
      .catch((err: unknown): void => {
        onListing({ forDraft: draft, source: failedCatalogSource(err, retry), ...NO_DETECTION });
        // A refusal for an address the draft has left says nothing about the one it holds now.
        const reason = trpcErrorReason(err);
        if (latest.current.addressKey === asked && reason !== null && URL_REFUSAL_CODES.has(reason)) {
          onUrlRefusal(err);
        }
      })
      // The answer now lives in the listing; drop the mutation's retained variables, which carry the draft key.
      .finally(list.clearError);
  };

  /** The list again with the picked model named, read for the server it identifies: the listing already shown stands unless
   *  the answer names one. */
  const detectFor = (model: string): void => {
    const asked = detectKey;
    void list
      .mutateAsync({
        providerId,
        ...(baseUrl === null ? {} : { baseUrl: baseUrl.trim() }),
        ...(Object.keys(named).length === 0 ? {} : { headers: named }),
        ...(ownServer === undefined ? {} : { declared: ownServer }),
        ...auth,
        model,
      })
      .then((result): void => {
        // An answer about a model or an address that is no longer the draft's says nothing about it as it stands. The draft's
        // own key moves when an answer sets its server type, so the answer is filed under the key the draft holds now.
        if (result.listed && latest.current.detectKey === asked) {
          const draft = latest.current.forDraft;
          onListing({ forDraft: draft, source: modelListSource(result, () => runCheck(draft)), ...detectionOf(result) });
        }
      })
      .catch((err: unknown): void => {
        // A refusal for an address the draft has left says nothing about the one it holds now.
        const reason = trpcErrorReason(err);
        if (latest.current.detectKey === asked && reason !== null && URL_REFUSAL_CODES.has(reason)) {
          onUrlRefusal(err);
        }
      })
      .finally(list.clearError);
  };

  const latest = useRef({ forDraft, addressKey, detectKey });
  useLayoutEffect(() => {
    latest.current = { forDraft, addressKey, detectKey };
  });
  const hosted = baseUrl === null;
  const detectNow = useEffectEvent(detectFor);
  useEffect(() => {
    if (!hosted && ready && pickedModel !== null) {
      detectNow(pickedModel);
    }
  }, [hosted, ready, pickedModel]);
  const listNow = useEffectEvent(runCheck);
  useEffect(() => {
    if (!(hosted && listsOnInput && ready)) {
      return;
    }
    listNow(forDraft);
  }, [hosted, listsOnInput, ready, forDraft]);

  if (hosted) {
    return null;
  }
  const needsUrl = !(ready || credentialUnavailable);
  return (
    <Row align="center" gap="field">
      <Button
        disabled={!ready}
        variant="outline"
        loading={list.isPending}
        onClick={(): void => runCheck(forDraft)}
        size="sm"
        {...(needsUrl ? { "aria-describedby": needsUrlId } : {})}
      >
        {LIST_MODELS_NAME}
      </Button>
      {needsUrl ? (
        <Text id={needsUrlId} voice="gloss">
          {LIST_MODELS_NEEDS_URL}
        </Text>
      ) : null}
    </Row>
  );
}
