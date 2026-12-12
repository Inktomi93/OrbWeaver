// The embedder-change confirm. A change that moves the owner to a new embedding generation deletes their index
// at once and rebuilds it, so the pane asks the server what the change would rebuild before writing it, and asks
// the user only when something stored would be rebuilt. Cancel writes nothing.
//
// Guarded edits run one at a time, in the order they were made: a second edit waits until the first has landed, been
// cancelled or been refused, and only then asks its own preview, so neither is lost and each is judged against the row
// the one before it left. A switch turning background work back on and a model change made with it are two such edits.
// An edit counts as waiting from its preview until its write lands, so a caller can mark its control busy for all of it.
//
// A refused edit's line names the edit and stands beside the next edit's confirm, so a refusal never hides a confirm. It
// stays until a later edit from the same control lands, because until then it is still true.
//
// Leaving the surface ends the queue. A hidden `<Activity>` and an unmount run the same effect cleanup, and React cannot
// say which it is, so the cleanup cannot wait for a return: it drops every edit not yet written, says so in a notice, and
// fences off any answer still on its way. A write already sent still lands.

import type { EmbedSpaceChangePreview, EmbedTargetRefusal } from "@orb/contracts/inference";
import { Text } from "@orb/ui/text";
import type { inferInput } from "@trpc/tanstack-react-query";
import type { ReactElement } from "react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { Trpc } from "#data";
import { useTRPCClient } from "#data";
import type { NotifyNotice } from "#lib";
import {
  embedRefusalText,
  notify,
  REINDEX_CONFIRM_COPY,
  refusedEditText,
  reindexConfirmDescription,
  reindexDroppedNotice,
  reindexNeedsConfirm,
  rethrowUnlessTrpcFailure,
  surfaceDeferredFailure,
  trpcErrorCode,
} from "#lib";
import { ConfirmDialog } from "./confirm-dialog.tsx";

/** The tRPC code of a request the server refused as bad input. */
const BAD_REQUEST_CODE = "BAD_REQUEST";

type EmbedSpaceChange = inferInput<Trpc["connection"]["embedSpaceChangePreview"]>["change"];

/** Makes the write. `checksEmbedder`: the server will check the new embedder before the write lands, because the write
 *  moves the index (or the preview could not tell), so the caller can say it is checking. A caller that returns the
 *  write's landing holds the next guarded edit until it settles; its failure stays the caller's to report. */
type GuardedWrite = (checksEmbedder: boolean) => PromiseLike<unknown> | undefined;

/** What a caller says about one guarded edit. */
export interface GuardOptions {
  /** The change in the user's words ("Model corpus-embed-v2"), named by its refusal line and by the notice that says it
   *  was dropped. */
  readonly name?: string;
  /** The control that made the edit: its refusal line stays until a later edit from the same control lands. */
  readonly site?: string;
  /** Runs when the edit is decided not to be written: its confirm cancelled, its preview refused, or the surface left
   *  before it was written, so a field holding the edit's draft can go back to the saved value. */
  readonly discarded?: () => void;
  /** Where focus goes when the edit's confirm closes and the control that made the edit is gone; `false` once it moved
   *  focus itself. */
  readonly returnFocus?: () => boolean;
}

/** A guarded edit waiting for its turn to ask the preview. `origin` is the control that had focus when the edit was made. */
interface QueuedEdit {
  readonly change: EmbedSpaceChange;
  readonly write: GuardedWrite;
  readonly options: GuardOptions;
  readonly origin: HTMLElement | null;
}

/** Where the edit at the head of the queue stands: none, asking its preview, held at the confirm (`preview` is `null`
 *  when the preview could not be read, so the confirm asks without counts), or written and landing. */
type Head =
  | { readonly phase: "none" }
  | { readonly phase: "asking"; readonly edit: QueuedEdit }
  | { readonly phase: "held"; readonly edit: QueuedEdit; readonly preview: EmbedSpaceChangePreview | null }
  | { readonly phase: "landing"; readonly edit: QueuedEdit };

type HeldEdit = Extract<Head, { readonly phase: "held" }>;

const NO_HEAD: Head = { phase: "none" };

/** How one judged edit left the head: settled, so the next takes its turn, or held at the confirm until the user answers. */
type Judged = "settled" | "held";

interface RefusedEdit {
  readonly refusal: EmbedTargetRefusal;
  readonly options: GuardOptions;
}

export interface ReindexConfirmOptions {
  /** Where focus lands when the confirm closes and neither the edit's control nor its own `returnFocus` took it; `false`
   *  once it moved focus itself. */
  readonly finalFocus?: () => boolean;
  /** The notice for edits dropped because the surface was left, from what each edit's caller said about it. */
  readonly droppedNotice?: (dropped: readonly GuardOptions[]) => NotifyNotice;
}

export interface ReindexConfirm {
  /** Write `change` through `write`, after the user confirms when it would rebuild a non-empty index. An edit made while
   *  another is still being judged, confirmed or landed waits its turn. */
  readonly guard: (change: EmbedSpaceChange, write: GuardedWrite, options?: GuardOptions) => void;
  /** How many guarded edits are not yet decided or landed: the one asking its preview or landing its write, and every one
   *  waiting behind the head. The one held at the confirm is not counted: the confirm itself is on screen. */
  readonly waiting: number;
  /** Some guarded edit is still being checked, waits its turn, or is landing; the caller says it is checking meanwhile. */
  readonly asking: boolean;
  readonly dialog: ReactElement;
}

const countedPhases: ReadonlySet<Head["phase"]> = new Set<Head["phase"]>(["asking", "landing"]);

function defaultDroppedNotice(dropped: readonly GuardOptions[]): NotifyNotice {
  return reindexDroppedNotice(dropped.length);
}

export function useReindexConfirm({ finalFocus, droppedNotice = defaultDroppedNotice }: ReindexConfirmOptions = {}): ReindexConfirm {
  const client = useTRPCClient();
  const queue = useRef<QueuedEdit[]>([]);
  // The confirm's edit is taken out of the head once, by whichever of confirm and cancel answers first.
  const head = useRef<Head>(NO_HEAD);
  // Bumped when the surface is left: an answer asked before it belongs to a queue that no longer exists.
  const generation = useRef(0);
  const [refused, setRefused] = useState<RefusedEdit | null>(null);
  const [pending, setPending] = useState<HeldEdit | null>(null);
  // The edit the confirm asked about last: it keeps the confirm's words and its focus return through the close.
  const [shown, setShown] = useState<HeldEdit | null>(null);
  const [waiting, setWaiting] = useState(0);

  const countWaiting = (): void => setWaiting(queue.current.length + (countedPhases.has(head.current.phase) ? 1 : 0));
  // Read at the cleanup, so a caller's notice built each render never re-runs the cleanup that drops the queue.
  const sayDropped = useEffectEvent((dropped: readonly GuardOptions[]): void => notify.warn(droppedNotice(dropped)));

  useEffect(
    () => (): void => {
      const unwritten = head.current.phase === "asking" || head.current.phase === "held" ? [head.current.edit, ...queue.current] : queue.current;
      generation.current += 1;
      queue.current = [];
      head.current = NO_HEAD;
      setPending(null);
      setWaiting(0);
      for (const edit of unwritten) {
        edit.options.discarded?.();
      }
      if (unwritten.length > 0) {
        sayDropped(unwritten.map((edit) => edit.options));
      }
    },
    [],
  );

  // A rejected landing is the caller's to report; the queue only needs it settled. A landed edit retires the refusal line
  // of an earlier edit from the same control, which is no longer what that control holds.
  const landing = async (edit: QueuedEdit, write: PromiseLike<unknown> | undefined, current: () => boolean): Promise<void> => {
    head.current = { phase: "landing", edit };
    countWaiting();
    await Promise.allSettled([write]);
    if (current() && edit.options.site !== undefined) {
      setRefused((line) => (line?.options.site === edit.options.site ? null : line));
    }
  };

  const hold = (edit: QueuedEdit, preview: EmbedSpaceChangePreview | null): Judged => {
    const held: HeldEdit = { phase: "held", edit, preview };
    head.current = held;
    setPending(held);
    setShown(held);
    countWaiting();
    return "held";
  };

  /** Ask one edit's preview and act on the answer. `current` is false once the surface was left while it asked. */
  const judge = async (edit: QueuedEdit, current: () => boolean): Promise<Judged> => {
    let preview: EmbedSpaceChangePreview;
    try {
      preview = await client.connection.embedSpaceChangePreview.mutate({ change: edit.change });
    } catch (error) {
      rethrowUnlessTrpcFailure(error);
      if (!current()) {
        return "settled";
      }
      // A preview the server refused as bad input (`BAD_REQUEST`) says nothing about the user's index, so it never raises
      // the "deletes your search index" confirm: the write goes on, and its own refusal of the same change (both run
      // `validatedPatch` first) is the answer the user reads. Any other tRPC failure cannot establish that writing is safe;
      // retain the unknown-cost confirmation. Any non-tRPC fault rejects.
      if (trpcErrorCode(error) !== BAD_REQUEST_CODE) {
        return hold(edit, null);
      }
      await landing(edit, edit.write(false), current);
      return "settled";
    }
    if (!current()) {
      return "settled";
    }
    if (preview.refusal !== null) {
      setRefused({ refusal: preview.refusal, options: edit.options });
      edit.options.discarded?.();
      return "settled";
    }
    if (reindexNeedsConfirm(preview)) {
      return hold(edit, preview);
    }
    await landing(edit, edit.write(preview.reindex), current);
    return "settled";
  };

  /** Hand the queue to `settle`'s edit and, once it is settled, to the next one. The `finally` is the only place a
   *  judged or confirmed edit gives the queue back, so no exit (answered, refused, rejected, a fault, or answered after
   *  the surface was left) can leave it stuck. */
  const run = (settle: (current: () => boolean) => Promise<Judged>): void => {
    const asked = generation.current;
    const current = (): boolean => generation.current === asked;
    let judged: Judged = "settled";
    settle(current)
      .then((outcome): void => {
        judged = outcome;
      })
      .finally((): void => {
        if (current() && judged === "settled") {
          head.current = NO_HEAD;
          advance();
        }
      })
      .catch(surfaceDeferredFailure);
  };

  function advance(): void {
    const edit = queue.current.shift();
    if (edit === undefined) {
      countWaiting();
      return;
    }
    head.current = { phase: "asking", edit };
    countWaiting();
    run((current) => judge(edit, current));
  }

  const take = (): HeldEdit | null => {
    const held = head.current.phase === "held" ? head.current : null;
    if (held !== null) {
      head.current = { phase: "landing", edit: held.edit };
    }
    setPending(null);
    return held;
  };

  const guard = (change: EmbedSpaceChange, write: GuardedWrite, options: GuardOptions = {}): void => {
    const focused = document.activeElement;
    queue.current.push({ change, write, options, origin: focused instanceof HTMLElement ? focused : null });
    if (head.current.phase === "none") {
      advance();
    } else {
      countWaiting();
    }
  };

  // Focus goes back to the control that made the edit, else where the edit's caller says, else where the surface says.
  // `false` tells the confirm that focus was placed.
  const returnFocus = (): boolean => {
    const origin = shown?.edit.origin ?? null;
    if (origin?.isConnected === true) {
      origin.focus();
      return false;
    }
    return shown?.edit.options.returnFocus?.() ?? finalFocus?.() ?? true;
  };

  const dialog = (
    <>
      {refused === null ? null : (
        <Text role="alert" tone="destructive" voice="gloss">
          {refused.options.name === undefined ? embedRefusalText(refused.refusal) : refusedEditText(refused.options.name, refused.refusal)}
        </Text>
      )}
      <ConfirmDialog
        title={REINDEX_CONFIRM_COPY.title}
        description={reindexConfirmDescription(shown?.preview ?? null)}
        confirmLabel={REINDEX_CONFIRM_COPY.confirmLabel}
        finalFocus={returnFocus}
        open={pending !== null}
        onOpenChange={(open): void => {
          // A close the confirm did not answer is a cancel: that edit is not written, and the next one takes its turn.
          const cancelled = open ? null : take();
          if (cancelled !== null) {
            cancelled.edit.options.discarded?.();
            run(() => Promise.resolve<Judged>("settled"));
          }
        }}
        onConfirm={(): void => {
          const confirmed = take();
          if (confirmed !== null) {
            run(async (current) => {
              await landing(confirmed.edit, confirmed.edit.write(confirmed.preview?.reindex ?? true), current);
              return "settled";
            });
          }
        }}
      />
    </>
  );
  return { guard, waiting, asking: waiting > 0, dialog };
}
