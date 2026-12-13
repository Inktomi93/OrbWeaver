// The invite mint dialog (migrated to `DismissDialog` DISMISS mode). Two modes: share link
// (untargeted, the raw token returns exactly once and is rendered with a copy button, never re-derivable)
// and invite by handle (targeted, delivered as a notification; an unknown handle renders its refusal
// inline, never silently degraded to a share link). Below the mint form: the outstanding-invites list,
// host-only, with per-row Revoke on pending. Uses DISMISS mode (not PROMPT) because the form body carries
// its own submit and the dialog's exit is just "Done".

import { INVITE_TARGET_UNKNOWN_CODE, SIGNUP_INVITES_MINTABLE, SIGNUP_MAX_TTL_DAYS, SIGNUP_MAX_USES } from "@orb/contracts/chat";
import { MULTI_USER_CONFIG_SUB } from "@orb/contracts/settings-catalog";
import { isLoopbackHost } from "@orb/kit/allowed-hosts";
import type { ChatId, ChatInviteId } from "@orb/kit/ids";
import { Badge } from "@orb/ui/badge";
import { Button } from "@orb/ui/button";
import { CopyButton } from "@orb/ui/copy-button";
import { Grid, Row, Stack } from "@orb/ui/layout";
import { ListRow } from "@orb/ui/list-row";
import { Separator } from "@orb/ui/separator";
import { Text } from "@orb/ui/text";
import { Toggle } from "@orb/ui/toggle";
import { ToggleGroup } from "@orb/ui/toggle-group";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { ReactElement, RefObject } from "react";
import { useState } from "react";
import type { StatusVocabulary } from "#components";
import { DialogFailure, DismissDialog, QueryBoundary, StatusChip } from "#components";
import type { Trpc } from "#data";
import {
  fetchLiveShare,
  QueryErrorState,
  SkeletonRows,
  useAuthConfig,
  useInvalidation,
  useLiveShare,
  useSettingsViewerView,
  useSuspenseQuery,
  useTRPC,
} from "#data";
import { ACCOUNT_HANDLE_FIELD_NAME, createdStamp, DIALOG_VERBS, notify, rethrowUnlessTrpcFailure, testId, timeLib, trpcErrorReason } from "#lib";
import { openConfigTo } from "#state";
import { useInviteForm } from "../hooks/use-invite-form.ts";
import { useCreateInvite, useRevokeInvite } from "../hooks/use-invite-mutations.ts";
import type { InviteFormValues } from "../lib/invite-form-model.ts";
import { asksSignup, inviteExpiryItems, inviteJoinLink, signupBounds, signupBoundsNotice, toCreateInviteInput } from "../lib/invite-form-model.ts";
import {
  CHAT_INVITE_PEOPLE_NAME,
  INVITE_BY_HANDLE_NAME,
  INVITE_OUTSTANDING_HEADING,
  INVITE_OUTSTANDING_READ,
  INVITE_SEND_NAME,
  INVITE_TARGET_UNKNOWN_TEXT,
  inviteRevokeName,
} from "../lib/members-names.ts";

type InviteView = inferOutput<Trpc["invites"]["listInvites"]>[number];

export interface InviteDialogProps {
  readonly chatId: ChatId;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The room's own invite trigger: a dialog another section asked for opens with no trigger focused. */
  readonly finalFocus?: RefObject<HTMLElement | null>;
}

export function InviteDialog({ chatId, open, onOpenChange, finalFocus }: InviteDialogProps): ReactElement {
  return (
    <DismissDialog
      open={open}
      onOpenChange={onOpenChange}
      {...(finalFocus === undefined ? {} : { finalFocus })}
      title={CHAT_INVITE_PEOPLE_NAME}
      description="Anyone with an invite link can join until it expires or runs out of uses."
      testKey="inviteDialog"
      dismissLabel={DIALOG_VERBS.done}
    >
      <Stack gap="block">
        <InviteMintForm
          chatId={chatId}
          onOpenSharing={(): void => {
            onOpenChange(false);
            openConfigTo("admin", MULTI_USER_CONFIG_SUB);
          }}
        />
        <Separator />
        <OutstandingInvites chatId={chatId} />
      </Stack>
    </DismissDialog>
  );
}

function isUnknownTarget(error: unknown): boolean {
  return trpcErrorReason(error) === INVITE_TARGET_UNKNOWN_CODE;
}

// D259 — the sign-up switch is drawn for a global admin in a mode that mints signup invites. A render gate
// only: an unresolved read hides it, and the mint verb refuses every other caller and mode on its own.
function useSignupOffered(): boolean {
  const { isAdmin } = useSettingsViewerView();
  const mode = useAuthConfig().data?.mode;
  return isAdmin && mode !== undefined && SIGNUP_INVITES_MINTABLE[mode];
}

function InviteMintForm({ chatId, onOpenSharing }: { readonly chatId: ChatId; readonly onOpenSharing: () => void }): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const createInvite = useCreateInvite({ trpc, invalidation, failureShownInline: "the invite dialog's own error toast" });
  const signupOffered = useSignupOffered();
  const [mintedLink, setMintedLink] = useState<string | null>(null);
  const [handleError, setHandleError] = useState<string | null>(null);
  const [signupError, setSignupError] = useState<string | null>(null);
  const [boundsNotice, setBoundsNotice] = useState<string | null>(null);

  const save = async (values: InviteFormValues): Promise<InviteFormValues> => {
    setHandleError(null);
    setSignupError(null);
    setMintedLink(null);
    const input = toCreateInviteInput(values, timeLib.now());
    try {
      // Read before the mint: the token shows once, so a link must never be built on a share state that failed to load.
      const share = values.mode === "link" ? await fetchLiveShare() : null;
      const { token } = await createInvite.mutateAsync({ chatId, input });
      if (share === null) {
        notify.success(`Invited ${values.handle.trim()}: they'll see it in their notifications.`);
        return { ...values, handle: "" };
      }
      setMintedLink(inviteJoinLink(token, share, globalThis.location.origin));
      return values;
    } catch (error) {
      if (values.mode === "handle" && isUnknownTarget(error)) {
        setHandleError(INVITE_TARGET_UNKNOWN_TEXT);
      } else if (input.allowSignup === true) {
        // Inline, not a toast: a toast paints under the modal backdrop. The server measures the expiry on its
        // own clock, so a longest-expiry link from a device whose clock runs ahead is refused here too.
        setSignupError("The server refused this sign-up link. Try a shorter expiry or fewer uses.");
      } else {
        notify.error("Couldn't create the invite.");
      }
      throw error;
    }
  };

  const { form } = useInviteForm({ mountKey: `invite:${chatId}`, serverValues: undefined, save });

  // Moves expiry and use limit inside the sign-up caps and names what moved. The writes skip the field listeners,
  // which clear the line on a manual edit.
  const applySignupBounds = (): void => {
    const bounds = signupBounds(form.state.values);
    const notice = signupBoundsNotice(form.state.values, bounds);
    form.setFieldValue("expiry", bounds.expiry, { dontRunListeners: true });
    form.setFieldValue("maxUses", bounds.maxUses, { dontRunListeners: true });
    setBoundsNotice(notice);
  };
  const clearBoundsNotice = (): void => setBoundsNotice(null);

  return (
    <form.AppForm>
      <form
        aria-label="Create an invite"
        onSubmit={(event): void => {
          event.preventDefault();
          event.stopPropagation();
          // The save's failure is already said, inline or by its own toast; the rethrow carries nothing new.
          form.handleSubmit().catch(rethrowUnlessTrpcFailure);
        }}
      >
        <Stack gap="block">
          <form.AppField
            name="mode"
            listeners={{
              // Handle mode drops sign-up and offers every expiry, so a share link that comes back with sign-up on
              // re-applies the caps rather than meeting a value they refuse.
              onChange: ({ value }): void => {
                if (value === "link" && form.state.values.allowSignup) {
                  applySignupBounds();
                  return;
                }
                clearBoundsNotice();
              },
            }}
          >
            {(field): ReactElement => (
              <ToggleGroup
                aria-label="Invite mode"
                fill={true}
                value={[field.state.value]}
                onValueChange={(groupValue): void => {
                  const next = groupValue[0];
                  if (typeof next === "string") {
                    field.handleChange(next);
                  }
                }}
              >
                <Toggle value="link">Share link</Toggle>
                <Toggle value="handle">{INVITE_BY_HANDLE_NAME}</Toggle>
              </ToggleGroup>
            )}
          </form.AppField>

          <form.Subscribe selector={(state): string => state.values.mode}>
            {(mode): ReactElement | null =>
              mode === "handle" ? (
                <Stack gap="field">
                  <form.AppField name="handle">
                    {(field): ReactElement => (
                      <field.TextField
                        label={ACCOUNT_HANDLE_FIELD_NAME}
                        description="Their exact handle: the invite lands in their notifications."
                        autoComplete="off"
                        data-testid={testId("inviteHandleInput")}
                      />
                    )}
                  </form.AppField>
                  {handleError === null ? null : <DialogFailure>{handleError}</DialogFailure>}
                </Stack>
              ) : null
            }
          </form.Subscribe>

          <form.Subscribe selector={(state): string => state.values.mode}>
            {(mode): ReactElement | null => (mode === "link" ? <LoopbackLinkWarning onOpenSharing={onOpenSharing} /> : null)}
          </form.Subscribe>

          <form.Subscribe selector={(state): boolean => asksSignup(state.values)}>
            {(signup): ReactElement => (
              // Two short controls: they share a row down to a cell's width each and stack below it, so at a
              // phone width the Expires trigger cannot squeeze Max uses out of room for its value.
              <Grid cols="cell" gap="field">
                <form.AppField name="expiry" listeners={{ onChange: clearBoundsNotice }}>
                  {(field): ReactElement => <field.SelectField label="Expires" items={inviteExpiryItems(signup)} />}
                </form.AppField>
                <form.AppField name="maxUses" listeners={{ onChange: clearBoundsNotice }}>
                  {(field): ReactElement => (
                    <field.NumberField
                      label="Max uses"
                      hint={signup ? `A sign-up link allows 1 to ${SIGNUP_MAX_USES} uses.` : "Empty = unlimited."}
                      min={1}
                      {...(signup ? { max: SIGNUP_MAX_USES } : {})}
                      step={1}
                    />
                  )}
                </form.AppField>
              </Grid>
            )}
          </form.Subscribe>

          {signupOffered ? (
            <form.Subscribe selector={(state): string => state.values.mode}>
              {(mode): ReactElement | null =>
                mode === "link" ? (
                  <Stack gap="field" data-testid={testId("inviteAllowSignup")}>
                    <form.AppField
                      name="allowSignup"
                      listeners={{
                        // A sign-up link needs a use limit and an expiry inside the caps: turning the switch on moves both
                        // there, so the owner's first sight of the switch is not an inline error.
                        onChange: ({ value }): void => {
                          if (value) {
                            applySignupBounds();
                            return;
                          }
                          clearBoundsNotice();
                        },
                      }}
                    >
                      {(field): ReactElement => (
                        <field.SwitchField
                          label="Let people without an account sign up"
                          description={`Each use creates an account and adds it to this room as a member. It needs 1 to ${SIGNUP_MAX_USES} uses and an expiry of ${SIGNUP_MAX_TTL_DAYS} days or less.`}
                        />
                      )}
                    </form.AppField>
                    {boundsNotice === null ? null : (
                      <Text voice="gloss" role="status">
                        {boundsNotice}
                      </Text>
                    )}
                    {signupError === null ? null : <DialogFailure>{signupError}</DialogFailure>}
                  </Stack>
                ) : null
              }
            </form.Subscribe>
          ) : null}

          <Row gap="field" justify="end">
            <form.Subscribe selector={(state): string => state.values.mode}>
              {(mode): ReactElement => (
                <form.SubmitButton data-testid={testId("inviteSubmit")}>{mode === "handle" ? INVITE_SEND_NAME : "Create link"}</form.SubmitButton>
              )}
            </form.Subscribe>
          </Row>

          {mintedLink === null ? null : (
            <Stack gap="field" data-testid={testId("inviteLinkResult")}>
              <Text voice="label">Copy it now: you won't see this link again.</Text>
              {/* Copied on arrival. A failed copy lands in this control's own status and field, inside the dialog:
                  a toast would paint under the modal backdrop, and the link is shown only once. */}
              <CopyButton autoCopy={true} copiedHint="Anyone with it can join." data-testid={testId("inviteCopyLink")} text={mintedLink} what="invite link">
                <Text voice="code" wrap="all">
                  {mintedLink}
                </Text>
              </CopyButton>
            </Stack>
          )}
        </Stack>
      </form>
    </form.AppForm>
  );
}

// A link minted on a loopback page opens only on this computer. While a share is up the link carries its public
// address instead, so the warning shows only when no share is live. Only an admin reaches the sharing settings, so
// only an admin is pointed there.
function LoopbackLinkWarning({ onOpenSharing }: { readonly onOpenSharing: () => void }): ReactElement | null {
  const share = useLiveShare().data;
  const { isAdmin } = useSettingsViewerView();
  if (share === undefined || share.state === "up" || !isLoopbackHost(globalThis.location.hostname)) {
    return null;
  }
  return (
    <Stack gap="tight" role="note" data-invite-warning="loopback">
      <Row gap="field" align="center">
        <Badge tone="warning" variant="solid">
          Only this computer
        </Badge>
      </Row>
      <Text voice="gloss" prose={true} cap="prose">
        {isAdmin
          ? "This page is open at a local address, so a link made here opens only on this computer. To invite a friend, start sharing, or open this app at an address they can reach."
          : "This page is open at a local address, so a link made here opens only on this computer. To invite a friend, open this app at an address they can reach, or ask the owner to start sharing."}
      </Text>
      {isAdmin ? (
        <Row>
          <Button type="button" variant="outline" size="sm" onClick={onOpenSharing} data-testid={testId("inviteOpenSharing")}>
            Open sharing settings
          </Button>
        </Row>
      ) : null}
    </Stack>
  );
}

function OutstandingInvites({ chatId }: { readonly chatId: ChatId }): ReactElement {
  return (
    <QueryBoundary
      resetKeys={[chatId]}
      fallback={<SkeletonRows count={OUTSTANDING_SKELETON_ROWS} shape="line" />}
      renderError={(_error, retry): ReactElement => <QueryErrorState label={INVITE_OUTSTANDING_READ} onRetry={retry} />}
    >
      <OutstandingInvitesList chatId={chatId} />
    </QueryBoundary>
  );
}

const OUTSTANDING_SKELETON_ROWS = 2;

function OutstandingInvitesList({ chatId }: { readonly chatId: ChatId }): ReactElement | null {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const { data: invites } = useSuspenseQuery(trpc.invites.listInvites.queryOptions({ chatId }));
  const revoke = useRevokeInvite({ trpc, invalidation });

  if (invites.length === 0) {
    return null;
  }
  return (
    <Stack gap="row" data-testid={testId("inviteOutstandingList")}>
      <Text as="span" voice="kicker">
        {INVITE_OUTSTANDING_HEADING}
      </Text>
      {invites.map((invite) => (
        <InviteRow key={invite.id} invite={invite} onRevoke={(inviteId): void => revoke.mutate({ chatId, inviteId })} />
      ))}
    </Stack>
  );
}

const INVITE_STATUS: StatusVocabulary<InviteView["status"]> = {
  pending: { label: "Pending", tone: "info" },
  accepted: { label: "Accepted", tone: "success" },
  declined: { label: "Declined", tone: "neutral" },
  expired: { label: "Expired", tone: "neutral" },
  revoked: { label: "Revoked", tone: "destructive" },
};

// What the row is: a sign-up link creates accounts, so it never reads as a plain share link, Revoke included.
function inviteKind(invite: InviteView): string {
  if (invite.invitedUserId !== null) {
    return "Targeted invite";
  }
  return invite.allowSignup ? "Sign-up link" : "Share link";
}

// The count of uses agrees with the limit it is a part of: "1 of 1 use left", "2 of 3 uses left".
function usesLeft(invite: InviteView): string {
  if (invite.maxUses === null) {
    return "unlimited uses";
  }
  return `${invite.remainingUses ?? 0} of ${invite.maxUses} ${invite.maxUses === 1 ? "use" : "uses"} left`;
}

// A targeted invite names who it is for, so two of them on one list are told apart.
function inviteTarget(invite: InviteView): string {
  return invite.invitedHandle === null ? "" : ` for ${invite.invitedHandle}`;
}

function InviteRow({ invite, onRevoke }: { readonly invite: InviteView; readonly onRevoke: (inviteId: ChatInviteId) => void }): ReactElement {
  const kind = inviteKind(invite);
  const target = inviteTarget(invite);
  const uses = usesLeft(invite);
  const expiry = invite.expiresAt === null ? "never expires" : `expires ${timeLib.formatRelative(invite.expiresAt)}`;
  // Two invites with the same limits differ only by when they were made, so the row says how old each one is.
  const age = createdStamp(timeLib, invite.createdAt);
  return (
    // ListRow floors the label's width, and in a narrow dialog Revoke takes its own line, so the limits
    // never run under it and the label never squeezes to nothing. Revoke is one compact control, so the
    // row stacks below `cq-24`: the `cq-32` default would stack it in the desktop dialog too.
    <ListRow
      stackActions={true}
      stackActionsAt="cq-24"
      actions={
        invite.status === "pending" ? (
          <Button type="button" variant="ghost" size="sm" onClick={(): void => onRevoke(invite.id)} aria-label={inviteRevokeName(kind, target)}>
            Revoke
          </Button>
        ) : null
      }
      leading={<StatusChip size="sm" status={invite.status} vocabulary={INVITE_STATUS} />}
      subtitle={`${uses} · ${expiry} · ${age}`}
      subtitleWrap={true}
      title={`${kind}${target}`}
    />
  );
}
