// The embedder-change confirm. A change that moves the owner to a new embedding generation deletes their index
// at once and rebuilds it, so the pane asks the server what the change would rebuild before writing it, and asks
// the user only when something stored would be rebuilt. Cancel writes nothing.
//
// Guarded edits run one at a time, in the order they were made: a second edit waits until the first has landed, been
// cancelled or been refused, and only then asks its own preview, so neither is lost and each is judged against the row
// the one before it left. A switch turning background work back on and a model change made with it are two such edits.

import type { EmbedSpaceChangePreview, EmbedTargetRefusal } from "@orb/contracts/inference";
import { Text } from "@orb/ui/text";
import type { inferInput } from "@trpc/tanstack-react-query";
import type { ReactElement } from "react";
import { useEffect, useRef, useState } from "react";
import type { Trpc } from "#data";
import { useTRPCClient } from "#data";
import { embedRefusalText, REINDEX_CONFIRM_COPY, reindexConfirmDescription, reindexNeedsConfirm, rethrowUnlessTrpcFailure, trpcErrorCode } from "#lib";
import type { ConfirmDialogProps } from "./confirm-dialog.tsx";
import { ConfirmDialog } from "./confirm-dialog.tsx";

/** The tRPC code of a request the server refused as bad input. */
const BAD_REQUEST_CODE = "BAD_REQUEST";

type EmbedSpaceChange = inferInput<Trpc["connection"]["embedSpaceChangePreview"]>["change"];

/** Makes the write. `checksEmbedder`: the server will check the new embedder before the write lands, because the write
 *  moves the index (or the preview could not tell), so the caller can say it is checking. A caller that returns the
 *  write's landing holds the next guarded edit until it settles; its failure stays the caller's to report. */
type GuardedWrite = (checksEmbedder: boolean) => PromiseLike<unknown> | undefined;

/** A guarded edit waiting for its turn to ask the preview. */
interface QueuedEdit {
  readonly change: EmbedSpaceChange;
  readonly write: GuardedWrite;
}

interface PendingWrite {
  /** `null` when the preview could not be read: the confirm still asks, without counts. */
  readonly preview: EmbedSpaceChangePreview | null;
  readonly write: GuardedWrite;
}

export interface ReindexConfirm {
  /** Write `change` through `write`, after the user confirms when it would rebuild a non-empty index. An edit made while
   *  another is still being judged or confirmed waits its turn. */
  readonly guard: (change: EmbedSpaceChange, write: GuardedWrite) => void;
  /** The server is still answering what a guarded change would rebuild; the caller says it is checking meanwhile. */
  readonly asking: boolean;
  readonly dialog: ReactElement;
}

/** `finalFocus`: where focus lands when the confirm closes, because the control that opened it may be gone. */
export function useReindexConfirm(finalFocus?: ConfirmDialogProps["finalFocus"]): ReindexConfirm {
  const client = useTRPCClient();
  const alive = useRef(true);
  const queue = useRef<QueuedEdit[]>([]);
  // An edit is between asking its preview and settling: the next one waits.
  const judging = useRef(false);
  // The edit the confirm is asking about, taken once by whichever of confirm and cancel answers first.
  const held = useRef<PendingWrite | null>(null);
  const [refusal, setRefusal] = useState<EmbedTargetRefusal | null>(null);
  const [pending, setPending] = useState<PendingWrite | null>(null);
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    alive.current = true;
    return (): void => {
      alive.current = false;
      queue.current = [];
    };
  }, []);

  const hold = (write: PendingWrite): void => {
    held.current = write;
    setPending(write);
  };
  const take = (): PendingWrite | null => {
    const write = held.current;
    held.current = null;
    setPending(null);
    return write;
  };
  // The landing's own failure is reported by the caller that returned it; the queue only waits for it to settle.
  const land = (landing: PromiseLike<unknown> | undefined): void => {
    void Promise.resolve(landing).then(advance, advance);
  };

  function advance(): void {
    const edit = queue.current.shift();
    if (edit === undefined || !alive.current) {
      judging.current = false;
      return;
    }
    judging.current = true;
    setAsking(true);
    void client.connection.embedSpaceChangePreview.mutate({ change: edit.change }).then(
      (preview): void => {
        if (!alive.current) {
          return;
        }
        setAsking(false);
        if (preview.refusal !== null) {
          setRefusal(preview.refusal);
          advance();
        } else if (reindexNeedsConfirm(preview)) {
          hold({ preview, write: edit.write });
        } else {
          land(edit.write(preview.reindex));
        }
      },
      // A preview the server refused as bad input (`BAD_REQUEST`) says nothing about the user's index, so it never raises
      // the "deletes your search index" confirm: the write goes on, and its own refusal of the same change (both run
      // `validatedPatch` first) is the answer the user reads. Any other tRPC failure cannot establish that writing is safe;
      // retain the unknown-cost confirmation. Any non-tRPC fault rejects.
      (error: unknown): void => {
        rethrowUnlessTrpcFailure(error);
        if (!alive.current) {
          return;
        }
        setAsking(false);
        if (trpcErrorCode(error) === BAD_REQUEST_CODE) {
          land(edit.write(false));
        } else {
          hold({ preview: null, write: edit.write });
        }
      },
    );
  }

  const guard = (change: EmbedSpaceChange, write: GuardedWrite): void => {
    setRefusal(null);
    queue.current.push({ change, write });
    if (!judging.current) {
      advance();
    }
  };

  const dialog =
    refusal !== null ? (
      <Text role="alert" tone="destructive" voice="gloss">
        {embedRefusalText(refusal)}
      </Text>
    ) : (
      <ConfirmDialog
        title={REINDEX_CONFIRM_COPY.title}
        description={reindexConfirmDescription(pending?.preview ?? null)}
        confirmLabel={REINDEX_CONFIRM_COPY.confirmLabel}
        {...(finalFocus === undefined ? {} : { finalFocus })}
        open={pending !== null}
        onOpenChange={(open): void => {
          // A close the confirm did not answer is a cancel: that edit is not written, and the next one takes its turn.
          if (!open && take() !== null) {
            advance();
          }
        }}
        onConfirm={(): void => {
          const confirmed = take();
          if (confirmed !== null) {
            land(confirmed.write(confirmed.preview?.reindex ?? true));
          }
        }}
      />
    );
  return { guard, asking, dialog };
}
