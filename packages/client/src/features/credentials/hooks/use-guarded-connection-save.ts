// The connection editor's rebuild-checked fields as one autosave form (D78), and the form's one save seam.
//
// Each save asks the rebuild gate (`useReindexConfirm`) before it writes, inside the seam, so the form's own driver stays
// the only save path: a save whose preview moves nothing writes like any autosave, the teardown flush included; a save
// that needs the confirm waits for it; and only a save still at its confirm when the editor goes is dropped, by the gate,
// with its notice.
//
// Saves run one at a time, each judged and written against the row the one before it left, because a change's cost
// depends on the change before it: background work switched back on, then the model changed, judged against the stored
// row would read "paused, no move" and land a space move with no confirm.
//
// A save sends only the fields the user changed since the values last stored, and of those only the ones the row does not
// already hold. The form holds every rebuild-checked field, so a field another writer moved (a second tab, through the
// bus refetch) differs from the form's older value; sending it would revert that writer.
//
// A change the seam does not store (its confirm cancelled or dropped, its preview refused, its write failed) is declined:
// the seam reports the row as stored, so the session puts the field back, and a save asked before the decline that still
// carries the declined value does not send it again.
//
// The form saves each commit at once, with no debounce: every control here commits a finished value (a click, a pick, a
// blur), so there are no keystrokes to gather, and an edit reaches its preview as soon as it is made. With no window to
// cover, the form keeps no crash draft. A draft would also write the transport headers and declared extras, free-form
// fields that can hold a credential, to the browser's storage, and the editor has no status line to say a restored draft
// is not yet saved.

import type { ConnectionTransportDoc, DeclaredCapability } from "@orb/contracts/inference";
import type { UserConnectionId } from "@orb/kit/ids";
import { useQueryClient } from "@tanstack/react-query";
import type { inferInput, inferOutput } from "@trpc/tanstack-react-query";
import { useRef, useState } from "react";
import type { GateVerdict, ReindexConfirm } from "#components";
import type { Trpc } from "#data";
import { peekQueryData } from "#data";
import { formValuesEqual } from "#forms";
import type { AutosaveSave } from "#forms/editor";
import { createAutosaveEntityForm } from "#forms/editor";
import type { GuardedField } from "../lib/connection-editor-model.ts";
import { guardedFieldsOf } from "../lib/connection-editor-model.ts";
import { guardedEditName } from "../lib/credentials-names.ts";

type ConnectionView = inferOutput<Trpc["connection"]["get"]>;
type ConnectionPatch = inferInput<Trpc["connection"]["update"]>["patch"];

/** A document the form holds whole. The form's path types stop at it, because the document holds open JSON (`extras`) whose
 *  paths the checker cannot list; the form compares it by content through {@link plainDraft}. */
interface WholeValue<T> {
  readonly read: () => T;
}

function whole<T>(value: T): WholeValue<T> {
  return { read: (): T => value };
}

// The fields the form holds as they are; the two documents are held whole.
const FLAT_FIELDS = ["baseUrl", "model", "modelCheck", "api", "allowBackground"] as const;
type FlatField = (typeof FLAT_FIELDS)[number];

/** The row's rebuild-checked fields the editor edits, and the model check that is written with the model, as the editor
 *  reads them. */
export interface GuardedPlain extends Partial<Pick<ConnectionView, FlatField>> {
  readonly declared?: DeclaredCapability | null;
  readonly transport?: ConnectionTransportDoc | null;
}

interface GuardedValues extends Pick<ConnectionView, FlatField> {
  readonly declared: WholeValue<DeclaredCapability | null>;
  readonly transport: WholeValue<ConnectionTransportDoc | null>;
}

/** The form's values. Partial, so the mint needs no stand-in row: every mount seeds the form from the row it edits. */
export type GuardedDraft = Partial<GuardedValues>;

/** The draft with its documents read. */
export function plainDraft({ declared, transport, ...flat }: GuardedDraft): GuardedPlain {
  return { ...flat, ...(declared === undefined ? {} : { declared: declared.read() }), ...(transport === undefined ? {} : { transport: transport.read() }) };
}

/** `plain` as the form holds it. */
export function draftOf({ declared, transport, ...flat }: GuardedPlain): GuardedDraft {
  return { ...flat, ...(declared === undefined ? {} : { declared: whole(declared) }), ...(transport === undefined ? {} : { transport: whole(transport) }) };
}

export const GuardedConnectionForm = createAutosaveEntityForm<GuardedDraft, UserConnectionId>({
  defaultValues: {},
  canonicalValues: plainDraft,
  debounceMs: 0,
});

/** The rebuild-checked fields of `row`: the form's server values, and what a declined save reports as stored. */
export function guardedValuesOf(row: ConnectionView): GuardedValues {
  const { baseUrl, model, modelCheck, api, declared, transport, allowBackground } = row;
  return { baseUrl, model, modelCheck, api, allowBackground, declared: whole(declared), transport: whole(transport) };
}

function plainRow(row: ConnectionView): Required<GuardedPlain> {
  const { baseUrl, model, modelCheck, api, declared, transport, allowBackground } = row;
  return { baseUrl, model, modelCheck, api, declared, transport, allowBackground };
}

/** Where an edit of a field says what became of it: the fact row it came from (`null` for a control above Advanced), and
 *  what to undo when it is not stored. */
interface GuardedEditNote {
  readonly factPath: string | null;
  /** The fact row's name, which names a `declared` edit more exactly than the field does. */
  readonly name?: string | undefined;
  readonly notStored?: (() => void) | undefined;
}

/** A save between its call and its settling, by the guarded fields it writes. */
interface GuardedTurn {
  readonly id: number;
  readonly fields: readonly GuardedField[];
  readonly factPath: string | null;
}

interface Decline {
  readonly field: GuardedField;
  readonly value: unknown;
  /** The last save asked before the decline: a save up to it that carries `value` is the declined edit again, such as the
   *  teardown flush resending the snapshot whose confirm was dropped. */
  readonly upTo: number;
}

/** The patch of `draft`'s fields that differ from every one of `from`, less what `declined` says not to send. The model
 *  check goes with the model only; on its own it is the list's correction, which the editor writes straight. */
function patchOf(
  draft: GuardedPlain,
  from: readonly GuardedPlain[],
  declined: (field: GuardedField, value: unknown) => boolean = (): boolean => false,
): ConnectionPatch {
  const { baseUrl, model, modelCheck, api, declared, transport, allowBackground } = draft;
  const sends = (field: GuardedField, value: unknown, of: (base: GuardedPlain) => unknown): boolean =>
    value !== undefined && from.every((base) => !formValuesEqual(value, of(base))) && !declined(field, value);
  return {
    ...(sends("baseUrl", baseUrl, (base) => base.baseUrl) && baseUrl !== undefined ? { baseUrl } : {}),
    ...(sends("model", model, (base) => base.model) && model !== undefined ? { model, ...(modelCheck === undefined ? {} : { modelCheck }) } : {}),
    ...(sends("api", api, (base) => base.api) && api !== undefined ? { api } : {}),
    ...(sends("declared", declared, (base) => base.declared) && declared !== undefined ? { declared } : {}),
    ...(sends("transport", transport, (base) => base.transport) && transport !== undefined ? { transport } : {}),
    ...(sends("allowBackground", allowBackground, (base) => base.allowBackground) && allowBackground !== undefined ? { allowBackground } : {}),
  };
}

export interface GuardedConnectionSaveOptions {
  readonly connectionId: UserConnectionId;
  readonly trpc: Trpc;
  /** The row the editor read, for a save asked before the cache holds one. */
  readonly connection: ConnectionView;
  readonly reindex: ReindexConfirm;
  /** Write a patch; resolves with the row the server stored, rejects with its refusal. */
  readonly write: (patch: ConnectionPatch) => Promise<ConnectionView>;
  readonly landed: () => void;
  readonly failed: (error: unknown, patch: ConnectionPatch, factPath: string | null) => void;
  /** Where the confirm returns focus when the control that made the change is gone. */
  readonly returnFocus: (factPath: string) => boolean;
}

export interface GuardedConnectionSave {
  readonly save: AutosaveSave<GuardedDraft>;
  /** Record where an edit of `fields` says what became of it; the newest edit of a field wins. */
  readonly note: (fields: readonly GuardedField[], note: GuardedEditNote) => void;
  /** The saves not yet settled that write a guarded field, oldest first. */
  readonly turns: readonly GuardedTurn[];
}

export function useGuardedConnectionSave({
  connectionId,
  trpc,
  connection,
  reindex,
  write,
  landed,
  failed,
  returnFocus,
}: GuardedConnectionSaveOptions): GuardedConnectionSave {
  const queryClient = useQueryClient();
  const asked = useRef(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const declines = useRef<Decline[]>([]);
  const notes = useRef(new Map<GuardedField, GuardedEditNote>());
  const [turns, setTurns] = useState<readonly GuardedTurn[]>([]);

  // The update's response seeds this read, so a save judged after another reads the row that one left.
  const rowNow = (): ConnectionView => peekQueryData(queryClient, trpc.connection.get.queryKey({ connectionId })) ?? connection;

  const noteOf = (fields: readonly GuardedField[]): GuardedEditNote => {
    const taken = fields.flatMap((field) => notes.current.get(field) ?? []);
    const factPath = taken.find((edit) => edit.factPath !== null)?.factPath ?? null;
    return {
      factPath,
      notStored: (): void => {
        for (const edit of new Set(taken)) {
          edit.notStored?.();
        }
      },
    };
  };

  const decline = (patch: ConnectionPatch, fields: readonly GuardedField[]): void => {
    for (const field of fields) {
      declines.current.push({ field, value: patch[field], upTo: asked.current });
    }
  };

  /** Judge and write the fields of one save the user changed since `saved`; resolves with the values now stored. */
  const settle = async (values: GuardedPlain, saved: GuardedPlain, id: number): Promise<GuardedValues> => {
    declines.current = declines.current.filter((declined) => declined.upTo >= id);
    const row = rowNow();
    const patch = patchOf(values, [saved, plainRow(row)], (field, value) =>
      declines.current.some((declined) => declined.field === field && formValuesEqual(declined.value, value)),
    );
    const fields = guardedFieldsOf(patch);
    if (fields.length === 0) {
      return guardedValuesOf(row);
    }
    const note = noteOf(fields);
    const site = note.factPath ?? fields.join();
    const { factPath } = note;
    const verdict: GateVerdict = await reindex.judge(
      { kind: "update", connectionId, patch },
      {
        names: fields.map((field) => notes.current.get(field)?.name ?? guardedEditName(field, patch)),
        site,
        ...(factPath === null ? {} : { row: factPath, returnFocus: (): boolean => returnFocus(factPath) }),
      },
    );
    if (verdict.kind !== "write") {
      decline(patch, fields);
      note.notStored?.();
      return guardedValuesOf(rowNow());
    }
    try {
      const stored = await write(patch);
      landed();
      reindex.landed(site);
      return guardedValuesOf(stored);
    } catch (error) {
      failed(error, patch, factPath);
      decline(patch, fields);
      note.notStored?.();
      return guardedValuesOf(rowNow());
    }
  };

  const save: AutosaveSave<GuardedDraft> = (draft, { saved: savedDraft, stored }) => {
    const values = plainDraft(draft);
    const saved = plainDraft(savedDraft);
    asked.current += 1;
    const id = asked.current;
    const fields = guardedFieldsOf(patchOf(values, [saved]));
    if (fields.length > 0) {
      setTurns((pending) => [...pending, { id, fields, factPath: noteOf(fields).factPath }]);
    }
    const settled = queue.current.then(() => settle(values, saved, id));
    const done = (): void => {
      setTurns((pending) => pending.filter((turn) => turn.id !== id));
    };
    // The next save waits for this one either way; the returned chain carries its failure to the autosave caller.
    queue.current = Promise.allSettled([settled]).then(done);
    return settled.then(stored);
  };

  const note = (fields: readonly GuardedField[], edit: GuardedEditNote): void => {
    for (const field of fields) {
      notes.current.set(field, edit);
    }
  };

  return { save, note, turns };
}
