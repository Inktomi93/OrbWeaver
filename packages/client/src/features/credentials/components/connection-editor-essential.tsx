// The ESSENTIAL tier's two non-trivial fields (inference program §5.3a · the step-3b mock `editor.html`
// Board A): the saved-on-blur text field the URL and the auto-minted name both use, and the MODEL field over
// the shared ModelPicker. Apart from `connection-editor.tsx`.

import type { ModelCheck, ModelKind, ProviderDef } from "@orb/contracts/inference";
import { modelIdSchema } from "@orb/contracts/inference";
import type { ModelId, UserConnectionId } from "@orb/kit/ids";
import { Button } from "@orb/ui/button";
import { Field } from "@orb/ui/field";
import { Input } from "@orb/ui/input";
import { Row, Stack } from "@orb/ui/layout";
import { useQuery } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { useEffect, useRef, useState } from "react";
import { connectionCatalogOptions, useTRPC } from "#data";
import { surfaceDeferredFailure } from "#lib";
import { modelIdExample } from "../lib/add-connection-form-model.ts";
import { editorPickerModels } from "../lib/connection-editor-model.ts";
import { failedCatalogSource, modelCheckOf, modelListSource, typedModelAllowed } from "../lib/model-picker-model.ts";
import type { ModelPickerProps } from "./model-picker.tsx";
import { ModelPicker } from "./model-picker.tsx";

/** A saved text field: uncontrolled, committed on BLUR. The row is the truth; the draft only exists between
 *  a keystroke and a blur, which is the window a controlled field would have to reconcile against a
 *  bus-driven refetch. */
export function SavedTextField({
  label,
  description,
  value,
  busy,
  error = null,
  onCommit,
  resetKey = 0,
  clearedLine,
}: {
  readonly label: string;
  readonly description: string;
  readonly value: string;
  readonly busy: boolean;
  /** The server's refusal of the last write to this field, in the field's own words. */
  readonly error?: string | null;
  readonly onCommit: (next: string) => void;
  /** Changed when the server refused a write, so the field drops the refused draft and shows the saved value. */
  readonly resetKey?: number | undefined;
  /** What the field says when it was emptied: the saved value stands, so an empty draft is dropped, not written. */
  readonly clearedLine: string;
}): ReactElement {
  // Counts the drafts dropped for being empty, so the field remounts onto the saved value and says why.
  const [dropped, setDropped] = useState(0);
  const [clearedShown, setClearedShown] = useState(false);
  return (
    <Field description={description} error={error ?? (clearedShown ? clearedLine : null)} label={label}>
      <Input
        autoComplete="off"
        defaultValue={value}
        disabled={busy}
        key={`${String(resetKey)}:${String(dropped)}:${value}`}
        onChange={(): void => setClearedShown(false)}
        onBlur={(event): void => {
          const next = event.target.value.trim();
          if (next === "") {
            setDropped((count) => count + 1);
            setClearedShown(true);
          } else if (next !== value) {
            onCommit(next);
          }
        }}
      />
    </Field>
  );
}

/** The MODEL field: the shared {@link ModelPicker} over this row's own list (`connection.catalogModels`). A list
 *  pick saves at once; a typed id saves when focus leaves the field, never per keystroke. `modelCheck` is
 *  what the list says about the saved id, so once the list has answered a stored check it contradicts is
 *  corrected, and a failed read corrects nothing: it is not a check. */
export function ModelField({
  connectionId,
  kind,
  model,
  modelCheck,
  listOwner,
  provider,
  busy,
  error,
  onCommit,
  resetKey,
}: {
  readonly connectionId: UserConnectionId;
  /** The row's kind: a built-in row's picker is narrowed to it (`editorPickerModels`). */
  readonly kind: ModelKind;
  readonly model: ModelId;
  readonly modelCheck: ModelCheck;
  /** Whose list this is, in the user's words — an endpoint's host, or the provider's label. */
  readonly listOwner: string;
  readonly provider: ProviderDef | undefined;
  readonly busy: boolean;
  /** The server's refusal of the last model write, in the field's own words. */
  readonly error: string | null;
  readonly onCommit: (next: ModelId, check: ModelCheck) => void;
  /** Changed when the server refused a write, so a refused model id goes back to the saved one. */
  readonly resetKey: number;
}): ReactElement {
  const trpc = useTRPC();
  // NON-suspense on purpose: a catalog read DIALS the provider (or the user's own box), and a failed dial is
  // the typed-id arm, not an error boundary for the whole editor.
  const catalog = useQuery({ ...connectionCatalogOptions(trpc, { connectionId }), retry: false });
  const recheck = (): void => {
    catalog.refetch().catch(surfaceDeferredFailure); // the query's own error state carries the failure
  };
  // The model check reads the whole list; only the picker's offer is narrowed.
  const source = catalogSource(catalog, recheck);
  const offered = pickerSource(source, { catalog: provider?.catalog ?? "url", kind, savedModel: model });
  const checkNow = modelCheckOf(source, model);
  // The searchable list is on screen; an empty answer renders the typed field instead.
  const listShown = offered.status === "listed" && offered.models.length > 0;

  // The draft is the field's text, so it holds the saved id widened for display and `commit` parses it back. It follows
  // the saved row: an outside save (another tab, a list pick here) replaces it, and so does a refusal.
  const [draft, setDraft] = useState(String(model));
  const [savedSeen, setSavedSeen] = useState({ model, resetKey });
  if (model !== savedSeen.model || resetKey !== savedSeen.resetKey) {
    setSavedSeen({ model, resetKey });
    setDraft(String(model));
  }

  // The draft last sent. A model write can wait its turn behind a rebuild confirm, which takes focus, so the saved model
  // is still the old one when focus leaves: the blur save would send the same pick again as a second edit, and that
  // second edit would ask its confirm again after the user cancelled the first. Typing clears it, so a retyped id saves.
  const sent = useRef<string | null>(null);
  const commit = (next: string): void => {
    const id = modelIdSchema.safeParse(next);
    if (id.success && id.data !== model) {
      sent.current = next;
      onCommit(id.data, modelCheckOf(source, id.data));
    }
  };

  // One correction per list answer: a save that comes back unchanged must not write again.
  const correctedFor = useRef<number | null>(null);
  const answeredAt = catalog.dataUpdatedAt;
  useEffect(() => {
    if (checkNow !== "unchecked" && !busy && checkNow !== modelCheck && correctedFor.current !== answeredAt) {
      correctedFor.current = answeredAt;
      onCommit(model, checkNow);
    }
  }, [busy, checkNow, modelCheck, model, onCommit, answeredAt]);

  return (
    <Stack
      gap="tight"
      onBlur={(event): void => {
        // Focus leaving the whole field is the typed id's save; moving inside it is not.
        if (!event.currentTarget.contains(event.relatedTarget) && draft !== sent.current) {
          commit(draft);
        }
      }}
    >
      <ModelPicker
        error={error}
        fitsRows={true}
        focusOnList={false}
        listOwner={listOwner}
        onValueChange={(next): void => {
          setDraft(next);
          // A list pick (a row, Enter, or "use as typed") is one deliberate choice: save it now, even when it repeats one.
          if (listShown) {
            commit(next);
          } else {
            sent.current = null;
          }
        }}
        placeholder={provider === undefined ? "" : modelIdExample(provider)}
        recentKey={provider?.id ?? ""}
        source={offered}
        typedAllowed={provider === undefined || typedModelAllowed(provider)}
        value={draft}
      />
      {checkNow === "unlisted" ? (
        <Row gap="field">
          <Button disabled={catalog.isFetching} variant="outline" onClick={recheck} size="sm">
            Check the list again
          </Button>
        </Row>
      ) : null}
    </Stack>
  );
}

/** The saved row's whole list read as a source. */
function catalogSource(
  catalog: { readonly isError: boolean; readonly error: unknown; readonly data: Parameters<typeof modelListSource>[0] | undefined },
  retry: () => void,
): ModelPickerProps["source"] {
  if (catalog.isError) {
    return failedCatalogSource(catalog.error, retry);
  }
  return catalog.data === undefined ? { status: "loading" } : modelListSource(catalog.data, retry);
}

/** The source the picker shows: a listed source narrowed by {@link editorPickerModels}, any other arm as it is. */
function pickerSource(source: ModelPickerProps["source"], row: Parameters<typeof editorPickerModels>[1]): ModelPickerProps["source"] {
  return source.status === "listed" ? { status: "listed", models: editorPickerModels(source.models, row) } : source;
}
