// The `/join` link landing (the multi-human invites lane) — the preview-then-confirm dialog the SPA
// root mounts when it captures a `?join=<token>` handoff (`data/join-token.ts`). An ANCHOR (it owns its
// Dialog — `orb/surface-consumes-container` keeps a surface from owning one; the first-run-persona-dialog precedent), mounted as an AppShell
// sibling by app-root.tsx while the deployment is multi-human capable.
//
// Flow: mount → `invites.previewInvite({ token })` (a mutation by transport design — the token rides
// the POST body, never a GET URL) → the MINIMAL preview (room · host · member count · mode — Part III
// §2: no roster identities, no history pre-join) → confirm → `invites.redeemInvite({ token })` (THE
// one participant-insert chokepoint) → navigate into the joined room via the #state seam. A bad/spent/
// foreign token is a leak-free NOT_FOUND both steps — rendered as ONE flat "invalid or expired" state
// (no oracle distinguishing which). Dismissing at any point just closes (the host's link stays usable
// until spent/expired).

import { Button } from "@orb/ui/button";
import { DialogDescription } from "@orb/ui/dialog";
import { Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import { useQueryClient } from "@tanstack/react-query";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { ReactElement } from "react";
import { useEffect, useRef, useState } from "react";
import { FlowDialog } from "#components";
import type { Trpc } from "#data";
import { notifyNewRoomPersona, useInvalidation, useTRPC } from "#data";
import { DEAD_INVITE_SENTENCE, DIALOG_VERBS, inviteRoomSentence, rethrowUnlessTrpcFailure, testId } from "#lib";
import { selectChat, setActiveSection } from "#state";
import { usePreviewInvite, useRedeemInvite } from "../hooks/use-invite-mutations.ts";
import { JOIN_CHAT_NAME, JOIN_CHECKING_TEXT, JOIN_DIALOG_TITLE, JOIN_NOT_NOW_NAME } from "../lib/members-names.ts";

type Preview = inferOutput<Trpc["invites"]["previewInvite"]>;

// An invite that can be redeemed is put off; any other state's dialog only closes.
const DISMISS_LABEL = {
  ready: JOIN_NOT_NOW_NAME,
  loading: DIALOG_VERBS.close,
  invalid: DIALOG_VERBS.close,
} as const satisfies Readonly<Record<PreviewState["kind"], typeof JOIN_NOT_NOW_NAME | typeof DIALOG_VERBS.close>>;

type PreviewState = { readonly kind: "loading" } | { readonly kind: "invalid" } | { readonly kind: "ready"; readonly preview: Preview };

export interface JoinInviteDialogProps {
  /** The raw invite token captured from `?join=` (already scrubbed from the URL by the caller). */
  readonly token: string;
  /** Close/teardown — the caller unmounts the dialog (join, dismiss, and invalid-close all end here). */
  readonly onDone: () => void;
}

/** The preview→confirm `/join` landing dialog. */
export function JoinInviteDialog({ token, onDone }: JoinInviteDialogProps): ReactElement {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const invalidation = useInvalidation();
  const preview = usePreviewInvite({ trpc, invalidation });
  const redeem = useRedeemInvite({ trpc, invalidation });
  const [state, setState] = useState<PreviewState>({ kind: "loading" });
  const popupRef = useRef<HTMLDivElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);
  // One-shot mount fire (ref-guarded against StrictMode's dev double-invoke + the hook identity churn):
  // preview is a POST-shaped READ — refiring is harmless server-side but would flap the UI state.
  const fired = useRef(false);
  const previewAsync = preview.mutateAsync;

  useEffect(() => {
    if (fired.current) {
      return;
    }
    fired.current = true;
    previewAsync({ token }).then(
      (result) => setState({ kind: "ready", preview: result }),
      // A preview the server refuses (a tRPC failure) reads as the flat invalid state; any other fault rejects.
      (error: unknown) => {
        rethrowUnlessTrpcFailure(error);
        setState({ kind: "invalid" });
      },
    );
  }, [previewAsync, token]);

  useEffect(() => {
    // The action mounts after preview resolves; leave focus alone if the reader already moved it.
    if (state.kind !== "loading" && document.activeElement === popupRef.current) {
      primaryRef.current?.focus();
    }
  }, [state.kind]);

  const join = (): void => {
    redeem.mutateAsync({ token }).then(
      ({ chat }) => {
        onDone();
        notifyNewRoomPersona(queryClient, trpc, chat);
        // The sanctioned cross-feature navigation seam (§5.1): land in the joined room.
        setActiveSection("chats");
        selectChat(chat.id);
      },
      (error: unknown) => {
        // The redeem raced an expiry/last-use — collapse to the same flat invalid state (no oracle).
        rethrowUnlessTrpcFailure(error);
        setState({ kind: "invalid" });
      },
    );
  };

  const commitName = redeem.isPending ? "Joining…" : JOIN_CHAT_NAME;
  return (
    <FlowDialog
      dismiss={{
        at: "footer",
        label: DISMISS_LABEL[state.kind],
        ...(state.kind === "invalid" ? { control: primaryRef } : {}),
      }}
      footer={
        state.kind === "ready" ? (
          <Button disabled={redeem.isPending} onClick={join} data-testid={testId("joinInviteConfirm")} ref={primaryRef}>
            {commitName}
          </Button>
        ) : undefined
      }
      title={JOIN_DIALOG_TITLE}
      open={true}
      onOpenChange={(next): void => {
        if (!next) {
          onDone();
        }
      }}
      popupProps={{
        "data-testid": testId("joinInviteDialog"),
        ref: popupRef,
        // The loading stage holds only the dismiss, so the popup takes focus until the primary action mounts.
        initialFocus: popupRef,
        onFocus: (event): void => {
          // Base UI can deliver its queued popup focus after the preview has already mounted the action.
          if (event.target === event.currentTarget) {
            primaryRef.current?.focus();
          }
        },
      }}
    >
      {state.kind === "loading" ? <Text voice="quiet">{JOIN_CHECKING_TEXT}</Text> : null}
      {state.kind === "invalid" ? <DialogDescription>{DEAD_INVITE_SENTENCE}</DialogDescription> : null}
      {state.kind === "ready" ? (
        <>
          <DialogDescription>{inviteRoomSentence(state.preview)}</DialogDescription>
          <Stack gap="field">
            <Text ink="muted" voice="label">
              {state.preview.modeLabel}
            </Text>
          </Stack>
        </>
      ) : null}
    </FlowDialog>
  );
}
