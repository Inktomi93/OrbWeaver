// The composer's Send: fires `chat.send` against the room's real chat row, and its Simple send (`chat.commitMessage`, the post
// that asks for no reply). Both upload the staged attachments first and name the one the server refused. Stop/streaming state reads from
// useTurnPhase, never from isPending here — the send mutation's promise stays open for the whole turn, not
// just the user row's commit.
//
// IT NO LONGER CREATES ANYTHING (D166). This hook used to carry
// the draft→committed COMMIT PATH: a first send lazily called `chat.startChat` with a nine-field carry of
// pre-send config (`resolveDraftCommit`), then sent into the room it had just minted. That path is gone —
// the room exists from the creation click, so a send is a send. Two whole failure classes go with it: the
// scope-key flip mid-send (the "first send doesn't clear the composer" bug) and the double-mint on a retry.

import type { AssetId, ChatId } from "@orb/kit/ids";
import { useQueryClient } from "@tanstack/react-query";
import type { inferInput } from "@trpc/tanstack-react-query";
import { useState } from "react";
import type { Trpc } from "#data";
import { createEntityMutation, isUploadFailure, roomRosterOptions, UploadRefusedError, useInvalidation, useTRPC, useUploadAsset } from "#data";
import {
  attachmentRefusalSentence,
  notify,
  rethrowUnlessTrpcFailure,
  trpcErrorCode,
  trpcErrorMessage,
  trpcErrorReason,
  turnMutationToast,
  viewerTimeZone,
} from "#lib";
import { holdRoomForSend, subscribeUserMessageCommitted } from "#state";
import { providerFailureReason, uncomposableOf } from "../lib/provider-failure-reason.ts";
import { clearReplyFailure, recordReplyFailure } from "../lib/reply-failure.ts";
import { SEND_FAILED_TITLE } from "../lib/send-failure-copy.ts";

// TData is `unknown` — the sent turn is bus-driven (messageCommitted/turnStarted/...), never read back.
const useSendMutation = createEntityMutation<inferInput<Trpc["chat"]["send"]>, unknown>({
  options: (trpc) => trpc.chat.send.mutationOptions(),
  // busDriven: the turn's messageCommitted/turnCompleted bus events already run the full chatReads
  // invalidation; a mutation-side invalidate here would double-refetch (the observed 4-5x/send storm).
  busDriven: true,
  // `runSend` states every failure itself, because only it knows whether the message landed before the reply failed.
  failureShownInline: "the composer's reply-failure line, or the send's own notice",
});

const useCommitMutation = createEntityMutation<inferInput<Trpc["chat"]["commitMessage"]>, unknown>({
  options: (trpc) => trpc.chat.commitMessage.mutationOptions(),
  busDriven: true,
  errorToast: (error) => turnMutationToast(error, "Couldn't post your message."),
});

// A failure after the message landed is the reply's: the composer's line states it, never a "couldn't send" toast over a
// message the room shows. A stale abort stays silent there too, since the bus owns that notice. A send the room never
// took keeps the turn toast, with the provider's reason beneath it when the provider failed, in the words the viewer may
// read: `viewerIsHost` is the room's cached roster answer, and an unread roster reads as a member.
function stateSendFailure(chatId: ChatId, error: unknown, landed: boolean, viewerIsHost: boolean): void {
  const title = turnMutationToast(error, SEND_FAILED_TITLE);
  if (title === null) {
    return;
  }
  if (landed) {
    recordReplyFailure(chatId, error);
    return;
  }
  const description = providerFailureReason(
    { reason: trpcErrorReason(error), message: trpcErrorMessage(error), uncomposable: uncomposableOf(error) },
    viewerIsHost,
  );
  notify.error(description === null ? title : { title, description });
}

export interface UseSendMessageOptions {
  readonly chatId: ChatId;
  /** Fires once the bus confirms the caller's own user row committed — the composer clears its draft
   *  here, never optimistically on submit, so a failed send leaves the draft intact for retry. */
  readonly onDraftCommitted?: (() => void) | undefined;
}

export interface UseSendMessageResult {
  readonly send: (content: string, attachments?: readonly File[]) => void;
  /** Post the draft and its attachments WITHOUT asking for a reply (Simple send). `onDraftCommitted` fires on success. */
  readonly commit: (content: string, attachments: readonly File[]) => void;
  readonly isPending: boolean;
  /** The attachment the server refused on the last send, until the next send: the strip marks its tile. */
  readonly refusedAttachment: File | null;
}

/** An attachment the server refused, and the refusal: the first one, since that is the rejection the send fails with. */
interface RefusedAttachment {
  readonly file: File;
  readonly error: UploadRefusedError;
}

async function uploadAttachments(
  upload: ReturnType<typeof useUploadAsset>,
  attachments: readonly File[],
  onRefused: (refused: RefusedAttachment) => void,
): Promise<AssetId[]> {
  if (attachments.length === 0) {
    return [];
  }
  const stored = await Promise.all(
    attachments.map((file) =>
      upload(file, "attachment").catch((error: unknown) => {
        if (error instanceof UploadRefusedError) {
          onRefused({ file, error });
        }
        throw error;
      }),
    ),
  );
  return stored.map((s) => s.assetId);
}

export function useSendMessage(opts: UseSendMessageOptions): UseSendMessageResult {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const queryClient = useQueryClient();
  const upload = useUploadAsset();
  const sendMutation = useSendMutation({ trpc, invalidation });
  const commitMutation = useCommitMutation({ trpc, invalidation });
  const [isPending, setIsPending] = useState(false);
  const [refusedAttachment, setRefusedAttachment] = useState<File | null>(null);

  // The upload is a raw POST outside the mutation, so its `errorToast` never sees a refusal: say it here, naming the
  // file the server refused and marking its tile, and rethrow so the draft and strip stay put.
  const uploadStaged = async (attachments: readonly File[]): Promise<AssetId[]> => {
    let refused: RefusedAttachment | undefined;
    return await uploadAttachments(upload, attachments, (first) => {
      refused ??= first;
    }).catch((err: unknown) => {
      if (refused !== undefined && refused.error === err) {
        setRefusedAttachment(refused.file);
        notify.error({ title: SEND_FAILED_TITLE, description: attachmentRefusalSentence(refused.file.name, refused.error) });
      } else {
        notify.error(SEND_FAILED_TITLE);
      }
      throw err;
    });
  };

  // We subscribe synchronously right before firing the mutation that produces the user's row — JS is
  // single-threaded and bus delivery needs a real network round-trip, so the subscribe always lands
  // before the event can arrive. A send that fails before commit never fires the user-role
  // messageCommitted, so onDraftCommitted never runs and the draft survives for retry untouched.
  const runSend = async (trimmed: string, attachments: readonly File[]): Promise<void> => {
    // Held from the upload until the send settles: leaving a new room mid-send must not reap it under the send.
    using _hold = holdRoomForSend(opts.chatId);
    const attachmentAssetIds = await uploadStaged(attachments);
    // Whether this send's own message landed: after that, a failure is the reply's, and the message is in the room.
    let landed = false;
    const unsubscribe = subscribeUserMessageCommitted(opts.chatId, () => {
      landed = true;
      opts.onDraftCommitted?.();
    });
    clearReplyFailure(opts.chatId);
    try {
      await sendMutation.mutateAsync({
        chatId: opts.chatId,
        content: trimmed,
        timeZone: viewerTimeZone(),
        ...(attachmentAssetIds.length > 0 ? { attachmentAssetIds, attachmentNames: attachments.map((file) => file.name) } : {}),
      });
    } catch (error) {
      // The server found no such room: re-read it. A room that proves gone is left for the chat list (`useRoomRead`) with the one
      // notice that offers the unsent text back; a room that still reads says the send failed.
      if (trpcErrorCode(error) === "NOT_FOUND") {
        await queryClient.query({ ...roomRosterOptions(trpc, { chatId: opts.chatId }), staleTime: 0 }).then(
          () => notify.error(SEND_FAILED_TITLE),
          (reread: unknown) => {
            if (trpcErrorCode(reread) !== "NOT_FOUND") {
              notify.error(SEND_FAILED_TITLE);
            }
          },
        );
      } else {
        const roster = queryClient.getQueryData(roomRosterOptions(trpc, { chatId: opts.chatId }).queryKey);
        stateSendFailure(opts.chatId, error, landed, roster?.viewerIsHost === true);
      }
      throw error;
    } finally {
      unsubscribe();
    }
  };

  const send = (content: string, attachments: readonly File[] = []): void => {
    const trimmed = content.trim();
    if (trimmed.length === 0 && attachments.length === 0) {
      return;
    }
    setIsPending(true);
    setRefusedAttachment(null);
    // `runSend` has already stated an upload or send failure (the upload's notice, the send's notice or the
    // reply-failure line); any other fault rejects.
    runSend(trimmed, attachments)
      .catch((error: unknown) => {
        if (!isUploadFailure(error)) {
          rethrowUnlessTrpcFailure(error);
        }
      })
      .finally(() => setIsPending(false));
  };

  const runCommit = async (trimmed: string, attachments: readonly File[]): Promise<void> => {
    using _hold = holdRoomForSend(opts.chatId);
    const attachmentAssetIds = await uploadStaged(attachments);
    await commitMutation.mutateAsync({
      chatId: opts.chatId,
      content: trimmed,
      timeZone: viewerTimeZone(),
      ...(attachmentAssetIds.length > 0 ? { attachmentAssetIds, attachmentNames: attachments.map((file) => file.name) } : {}),
    });
    opts.onDraftCommitted?.();
  };

  const commit = (content: string, attachments: readonly File[]): void => {
    const trimmed = content.trim();
    if (trimmed.length === 0 && attachments.length === 0) {
      return;
    }
    setIsPending(true);
    setRefusedAttachment(null);
    // The upload's notice and the mutation's own `errorToast` have stated a failure; any other fault rejects.
    runCommit(trimmed, attachments)
      .catch((error: unknown) => {
        if (!isUploadFailure(error)) {
          rethrowUnlessTrpcFailure(error);
        }
      })
      .finally(() => setIsPending(false));
  };

  return {
    send,
    commit,
    isPending,
    refusedAttachment,
  };
}
