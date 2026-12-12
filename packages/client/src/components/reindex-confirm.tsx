// The embedder-change confirm. A change that moves the owner to a new embedding generation deletes their index
// at once and rebuilds it, so the pane asks the server what the change would rebuild before writing it, and asks
// the user only when something stored would be rebuilt. Cancel writes nothing.
//
// Guarded edits run one at a time, in the order they were made: a second edit waits until the first has landed, been
// cancelled or been refused, and only then asks its own preview, so neither is lost and each is judged against the row
// the one before it left. A switch turning background work back on and a model change made with it are two such edits.
//
// Leaving the surface ends the queue. A hidden `<Activity>` and an unmount run the same effect cleanup, and React cannot
// say which it is, so the cleanup cannot wait for a return: it drops every edit not yet written, says so in a notice, and
// fences off any answer still on its way. A write already sent still lands.

import type { EmbedSpaceChangePreview, EmbedTargetRefusal } from "@orb/contracts/inference";
import { Text } from "@orb/ui/text";
import type { inferInput } from "@trpc/tanstack-react-query";
import type { ReactElement } from "react";
import { useEffect, useRef, useState } from "react";
import type { Trpc } from "#data";
import { useTRPCClient } from "#data";
import {
  embedRefusalText,
  notify,
  REINDEX_CONFIRM_COPY,
  reindexConfirmDescription,
  reindexDroppedNotice,
  reindexNeedsConfirm,
  rethrowUnlessTrpcFailure,
  surfaceDeferredFailure,
  trpcErrorCode,
} from "#lib";
import type { ConfirmDialogProps } from "./confirm-dialog.tsx";
import { ConfirmDialog } from "./confirm-dialog.tsx";

/** The tRPC code of a request the server refused as bad input. */
const BAD_REQUEST_CODE = "BAD_REQUEST";

type EmbedSpaceChange = inferInput<Trpc["connection"]["embedSpaceChangePreview"]>["change"];

/** Makes the write. `checksEmbedder`: the server will check the new embedder before the write lands, because the write
 *  moves the index (or the preview could not tell), so the caller can say it is checking. A caller that returns the
 *  write's landing holds the next guarded edit until it settles; its failure stays the caller's to report. */
type GuardedWrite = (checksEmbedder: boolean) => PromiseLike<unknown> | undefined;

/** A guarded edit waiting for its turn to ask the preview. `discarded` runs when the edit is decided not to be written: its
 *  confirm cancelled, its preview refused, or the surface left before it was written. */
interface QueuedEdit {
  readonly change: EmbedSpaceChange;
  readonly write: GuardedWrite;
  readonly discarded: (() => void) | undefined;
}

/** Where the edit at the head of the queue stands: none, asking its preview, held at the confirm (`preview` is `null`
 *  when the preview could not be read, so the confirm asks without counts), or written and settling. */
type Head =
  | { readonly phase: "none" }
  | { readonly phase: "asking"; readonly edit: QueuedEdit }
  | { readonly phase: "held"; readonly edit: QueuedEdit; readonly preview: EmbedSpaceChangePreview | null }
  | { readonly phase: "settling" };

type HeldEdit = Extract<Head, { readonly phase: "held" }>;

const NO_HEAD: Head = { phase: "none" };
const SETTLING: Head = { phase: "settling" };

/** How one judged edit left the head: settled, so the next takes its turn, or held at the confirm until the user answers. */
type Judged = "settled" | "held";

export interface ReindexConfirm {
  /** Write `change` through `write`, after the user confirms when it would rebuild a non-empty index. An edit made while
   *  another is still being judged or confirmed waits its turn. `discarded` runs when the edit is not written (a cancelled
   *  confirm, a refused preview, the surface left), so a field holding the edit's draft can go back to the saved value. */
  readonly guard: (change: EmbedSpaceChange, write: GuardedWrite, discarded?: () => void) => void;
  /** How many guarded edits are not yet decided: the one asking its preview and every one waiting behind the head. */
  readonly waiting: number;
  /** Some guarded edit is still being checked or waits its turn; the caller says it is checking meanwhile. */
  readonly asking: boolean;
  readonly dialog: ReactElement;
}

/** `finalFocus`: where focus lands when the confirm closes, because the control that opened it may be gone. */
export function useReindexConfirm(finalFocus?: ConfirmDialogProps["finalFocus"]): ReindexConfirm {
  const client = useTRPCClient();
  const queue = useRef<QueuedEdit[]>([]);
  // The confirm's edit is taken out of the head once, by whichever of confirm and cancel answers first.
  const head = useRef<Head>(NO_HEAD);
  // Bumped when the surface is left: an answer asked before it belongs to a queue that no longer exists.
  const generation = useRef(0);
  const [refusal, setRefusal] = useState<EmbedTargetRefusal | null>(null);
  const [pending, setPending] = useState<HeldEdit | null>(null);
  const [waiting, setWaiting] = useState(0);

  const countWaiting = (): void => setWaiting(queue.current.length + (head.current.phase === "asking" ? 1 : 0));

  useEffect(
    () => (): void => {
      const unwritten = head.current.phase === "asking" || head.current.phase === "held" ? [head.current.edit, ...queue.current] : queue.current;
      generation.current += 1;
      queue.current = [];
      head.current = NO_HEAD;
      setPending(null);
      setWaiting(0);
      for (const edit of unwritten) {
        edit.discarded?.();
      }
      if (unwritten.length > 0) {
        notify.warn(reindexDroppedNotice(unwritten.length));
      }
    },
    [],
  );

  // A rejected landing is the caller's to report; the queue only needs it settled.
  const landing = async (write: PromiseLike<unknown> | undefined): Promise<void> => {
    head.current = SETTLING;
    await Promise.allSettled([write]);
  };

  const hold = (edit: QueuedEdit, preview: EmbedSpaceChangePreview | null): Judged => {
    const held: HeldEdit = { phase: "held", edit, preview };
    head.current = held;
    setPending(held);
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
      await landing(edit.write(false));
      return "settled";
    }
    if (!current()) {
      return "settled";
    }
    if (preview.refusal !== null) {
      setRefusal(preview.refusal);
      edit.discarded?.();
      return "settled";
    }
    if (reindexNeedsConfirm(preview)) {
      return hold(edit, preview);
    }
    await landing(edit.write(preview.reindex));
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
      head.current = SETTLING;
    }
    setPending(null);
    return held;
  };

  const guard = (change: EmbedSpaceChange, write: GuardedWrite, discarded?: () => void): void => {
    setRefusal(null);
    queue.current.push({ change, write, discarded });
    if (head.current.phase === "none") {
      advance();
    } else {
      countWaiting();
    }
  };

  const dialog = (
    <>
      {/* A refused edit's line and the next edit's confirm stand side by side, so a refusal never hides a confirm. */}
      {refusal === null ? null : (
        <Text role="alert" tone="destructive" voice="gloss">
          {embedRefusalText(refusal)}
        </Text>
      )}
      <ConfirmDialog
        title={REINDEX_CONFIRM_COPY.title}
        description={reindexConfirmDescription(pending?.preview ?? null)}
        confirmLabel={REINDEX_CONFIRM_COPY.confirmLabel}
        {...(finalFocus === undefined ? {} : { finalFocus })}
        open={pending !== null}
        onOpenChange={(open): void => {
          // A close the confirm did not answer is a cancel: that edit is not written, and the next one takes its turn.
          const cancelled = open ? null : take();
          if (cancelled !== null) {
            cancelled.edit.discarded?.();
            run(() => Promise.resolve<Judged>("settled"));
          }
        }}
        onConfirm={(): void => {
          const confirmed = take();
          if (confirmed !== null) {
            run(async () => {
              await landing(confirmed.edit.write(confirmed.preview?.reindex ?? true));
              return "settled";
            });
          }
        }}
      />
    </>
  );
  return { guard, waiting, asking: waiting > 0, dialog };
}
