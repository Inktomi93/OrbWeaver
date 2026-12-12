// The embedder-change gate. A change that moves the owner to a new embedding generation deletes their index at once
// and rebuilds it, so the caller asks the gate before writing it: the gate reads the server's preview of what the change
// would rebuild and asks the user only when something stored would be rebuilt. The gate never writes. It answers, and
// the caller's own save path writes, so a surface's one persistence seam stays its only save driver (D78).
//
// Judgements run one at a time, in the order they were asked, so two confirms never stand at once and each is judged
// against the row the one before it left.
//
// A refused edit's line names the edit and stands beside the next edit's confirm, so a refusal never hides a confirm. The
// caller places it under the control that made the edit (`refused`, with the row the caller named), never in the control's
// own row. It stays until the caller reports that a later edit from the same control landed, because until then it is
// still true.
//
// Leaving the surface (a hidden `<Activity>` or an unmount; React runs the same cleanup for both) cannot ask a confirm:
// a judgement that needs one is dropped and named in a notice, and every other judgement still answers `write`, so an
// edit that moves nothing is written as if the user had stayed.

import type { EmbedSpaceChangePreview, EmbedTargetRefusal } from "@orb/contracts/inference";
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
import { EmbedRefusalAlert } from "./embed-refusal-alert.tsx";

/** The tRPC code of a request the server refused as bad input. */
const BAD_REQUEST_CODE = "BAD_REQUEST";

type EmbedSpaceChange = inferInput<Trpc["connection"]["embedSpaceChangePreview"]>["change"];

/** The gate's answer about one change. `write`: write it now; `checksEmbedder` says the server will check the new
 *  embedder before the write lands (the write moves the index, or the preview could not tell). Every other answer means
 *  the change is not to be written: the server refused it, the user cancelled its confirm, or the surface was left
 *  before a confirm it needed could be asked or answered. */
export type GateVerdict =
  | { readonly kind: "write"; readonly checksEmbedder: boolean }
  | { readonly kind: "refused" }
  | { readonly kind: "cancelled" }
  | { readonly kind: "dropped" };

/** What a caller says about one change. */
interface GuardOptions {
  /** The change in the user's words, one name per field it sets ("Model corpus-embed-v2"): its confirm names it by these
   *  when the server cannot name the facts it moves, and so do its refusal line and the notice that says it was dropped. */
  readonly names?: readonly string[];
  /** The control that made the change: its refusal line stays until the caller reports a later landing from it. */
  readonly site?: string;
  /** The row on the surface the change was made in, where the caller places its refusal line; none for a control that
   *  has no row of its own. */
  readonly row?: string;
  /** Where focus goes when the change's confirm closes and the control that made it is gone; `false` once it moved
   *  focus itself. */
  readonly returnFocus?: () => boolean;
}

/** A judgement waiting for its turn. `origin` is the control that had focus when the change was asked about. */
interface Judgement {
  readonly change: EmbedSpaceChange;
  readonly options: GuardOptions;
  readonly origin: HTMLElement | null;
  readonly answer: (verdict: GateVerdict) => void;
}

/** The judgement at the head of the queue: none, asking its preview, or held at the confirm (`preview` is `null` when
 *  the preview could not be read, so the confirm asks without counts). */
type Head =
  | { readonly phase: "none" }
  | { readonly phase: "asking"; readonly judgement: Judgement }
  | { readonly phase: "held"; readonly judgement: Judgement; readonly preview: EmbedSpaceChangePreview | null };

type HeldJudgement = Extract<Head, { readonly phase: "held" }>;

const NO_HEAD: Head = { phase: "none" };
const WRITE_UNCHECKED: GateVerdict = { kind: "write", checksEmbedder: false };

interface RefusedEdit {
  readonly refusal: EmbedTargetRefusal;
  readonly options: GuardOptions;
}

export interface ReindexConfirmOptions {
  /** Where focus lands when the confirm closes and neither the change's control nor its own `returnFocus` took it;
   *  `false` once it moved focus itself. */
  readonly finalFocus?: () => boolean;
  /** The notice for a change dropped because the surface was left before its confirm, from what its caller said. */
  readonly droppedNotice?: (dropped: GuardOptions) => NotifyNotice;
}

export interface ReindexConfirm {
  /** Ask whether `change` may be written now. Resolves once the preview answered and, when the change would rebuild a
   *  non-empty index, once the user answered its confirm. A change asked while another is judged waits its turn. */
  readonly judge: (change: EmbedSpaceChange, options?: GuardOptions) => Promise<GateVerdict>;
  /** A change from the control `site` was written: its refusal line, if any, is no longer true. */
  readonly landed: (site: string) => void;
  /** How many changes are being judged: the one asking its preview and every one waiting its turn. The one held at the
   *  confirm is not counted: the confirm itself is on screen. */
  readonly waiting: number;
  /** Some change is being judged; the caller says it is checking meanwhile. */
  readonly asking: boolean;
  /** The confirm is asking about a change. */
  readonly holding: boolean;
  /** The line for the last change the server refused before its confirm, and the row the caller placed it at. */
  readonly refused: RefusedLine | null;
  readonly dialog: ReactElement;
}

/** A refused change's line, for the caller to place under the control that made it. */
interface RefusedLine {
  readonly line: ReactElement;
  /** {@link GuardOptions.row}, or `null` when the caller named none. */
  readonly row: string | null;
}

export function useReindexConfirm({ finalFocus, droppedNotice = reindexDroppedNotice }: ReindexConfirmOptions = {}): ReindexConfirm {
  const client = useTRPCClient();
  const queue = useRef<Judgement[]>([]);
  // The confirm's judgement is taken out of the head once, by whichever of confirm and cancel answers first.
  const head = useRef<Head>(NO_HEAD);
  // True while the surface is hidden or gone: no confirm can be asked or answered.
  const left = useRef(false);
  const [refused, setRefused] = useState<RefusedEdit | null>(null);
  const [pending, setPending] = useState<HeldJudgement | null>(null);
  // The judgement the confirm asked about last: it keeps the confirm's words and its focus return through the close.
  const [shown, setShown] = useState<HeldJudgement | null>(null);
  const [waiting, setWaiting] = useState(0);

  const countWaiting = (): void => setWaiting(queue.current.length + (head.current.phase === "asking" ? 1 : 0));
  const drop = (judgement: Judgement): void => {
    notify.warn(droppedNotice(judgement.options));
    judgement.answer({ kind: "dropped" });
  };

  // A confirm held when the surface goes can no longer be answered: its change is dropped and the next takes its turn.
  const leave = useEffectEvent((): void => {
    left.current = true;
    const current = head.current;
    if (current.phase === "held") {
      head.current = NO_HEAD;
      setPending(null);
      drop(current.judgement);
      advance();
    }
  });

  useEffect(() => {
    left.current = false;
    return (): void => leave();
  }, []);

  /** Ask one change's preview and answer it, or hold it at the confirm. */
  const ask = async (judgement: Judgement): Promise<"answered" | "held"> => {
    let preview: EmbedSpaceChangePreview;
    try {
      preview = await client.connection.embedSpaceChangePreview.mutate({ change: judgement.change });
    } catch (error) {
      rethrowUnlessTrpcFailure(error);
      // A preview the server refused as bad input (`BAD_REQUEST`) says nothing about the user's index, so it never raises
      // the "deletes your search index" confirm: the write goes on, and its own refusal of the same change (both run
      // `validatedPatch` first) is the answer the user reads. Any other tRPC failure cannot establish that writing is safe;
      // retain the unknown-cost confirmation. Any non-tRPC fault rejects.
      if (trpcErrorCode(error) === BAD_REQUEST_CODE) {
        judgement.answer(WRITE_UNCHECKED);
        return "answered";
      }
      return hold(judgement, null);
    }
    if (preview.refusal !== null) {
      setRefused({ refusal: preview.refusal, options: judgement.options });
      judgement.answer({ kind: "refused" });
      return "answered";
    }
    if (reindexNeedsConfirm(preview)) {
      return hold(judgement, preview);
    }
    judgement.answer({ kind: "write", checksEmbedder: preview.reindex });
    return "answered";
  };

  const hold = (judgement: Judgement, preview: EmbedSpaceChangePreview | null): "answered" | "held" => {
    if (left.current) {
      drop(judgement);
      return "answered";
    }
    const held: HeldJudgement = { phase: "held", judgement, preview };
    head.current = held;
    setPending(held);
    setShown(held);
    countWaiting();
    return "held";
  };

  // The `finally` is the only place a judgement that was not held gives the turn on, so no exit (answered, refused, a
  // fault) can leave the queue stuck; a held one gives it on when the confirm, a cancel or a leave answers it.
  function advance(): void {
    const judgement = queue.current.shift();
    if (judgement === undefined) {
      head.current = NO_HEAD;
      countWaiting();
      return;
    }
    head.current = { phase: "asking", judgement };
    countWaiting();
    let outcome: "answered" | "held" = "answered";
    ask(judgement)
      .then((asked): void => {
        outcome = asked;
      })
      .finally((): void => {
        if (outcome === "answered") {
          advance();
        }
      })
      .catch(surfaceDeferredFailure);
  }

  const take = (): HeldJudgement | null => {
    const held = head.current.phase === "held" ? head.current : null;
    head.current = NO_HEAD;
    setPending(null);
    return held;
  };

  const judge = (change: EmbedSpaceChange, options: GuardOptions = {}): Promise<GateVerdict> => {
    const focused = document.activeElement;
    const { promise, resolve } = Promise.withResolvers<GateVerdict>();
    queue.current.push({ change, options, origin: focused instanceof HTMLElement ? focused : null, answer: resolve });
    if (head.current.phase === "none") {
      advance();
    } else {
      countWaiting();
    }
    return promise;
  };

  const landed = (site: string): void => setRefused((line) => (line?.options.site === site ? null : line));

  // Focus goes back to the control that made the change, else where the change's caller says, else where the surface
  // says. `false` tells the confirm that focus was placed. A control can still be on the page and take no focus (a closed
  // list's option), so the origin counts only when focus landed on it.
  const returnFocus = (): boolean => {
    const origin = shown?.judgement.origin ?? null;
    origin?.focus();
    if (origin !== null && document.activeElement === origin) {
      return false;
    }
    return shown?.judgement.options.returnFocus?.() ?? finalFocus?.() ?? true;
  };

  const refusedLine: RefusedLine | null =
    refused === null
      ? null
      : {
          line: (
            <EmbedRefusalAlert refusal={refused.refusal}>
              {refused.options.names === undefined || refused.options.names.length === 0
                ? embedRefusalText(refused.refusal)
                : refusedEditText(refused.options.names.join("; "), refused.refusal)}
            </EmbedRefusalAlert>
          ),
          row: refused.options.row ?? null,
        };
  const dialog = (
    <ConfirmDialog
      title={REINDEX_CONFIRM_COPY.title}
      description={reindexConfirmDescription(shown?.preview ?? null, shown?.judgement.options.names)}
      confirmLabel={REINDEX_CONFIRM_COPY.confirmLabel}
      finalFocus={returnFocus}
      open={pending !== null}
      onOpenChange={(open): void => {
        // A close the confirm did not answer is a cancel: that change is not written, and the next one takes its turn.
        const cancelled = open ? null : take();
        if (cancelled !== null) {
          cancelled.judgement.answer({ kind: "cancelled" });
          advance();
        }
      }}
      onConfirm={(): void => {
        const confirmed = take();
        if (confirmed !== null) {
          confirmed.judgement.answer({ kind: "write", checksEmbedder: confirmed.preview?.reindex ?? true });
          advance();
        }
      }}
    />
  );
  return { judge, landed, waiting, asking: waiting > 0, holding: pending !== null, refused: refusedLine, dialog };
}
