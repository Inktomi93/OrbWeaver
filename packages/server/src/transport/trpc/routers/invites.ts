// transport/trpc/routers/invites — the multi-HUMAN membership surface (FINAL-Auth-Modes
// §7 P1; docs/law/Tier-4-Transport.md §"multi-human surface"). PURE WIRING: the invite lifecycle + the
// human-membership-lifecycle verbs (domain/chat/verbs/{invites,roster}.ts) were built + tested + classified
// in the authority matrix long before this router existed — every procedure here is a thin
// validate → `ctx.services.chat.<verb>` pass-through; authority (requireHost / requireParticipant / the
// nominee self-check) lives INSIDE each verb (the sibling chat-router shape).
//
// EVERY procedure rides `multiHumanProcedure` (the B4 capability belt): while the deployment cannot seat
// a second human the whole router answers NOT_FOUND, leak-free. This router carries the human-membership
// verbs + the owner≠host agent-seat REQUEST (a multi-human consent flow, the nominateHostHandoff shape).
// Actual seating is NOT here — character seating (`chat.addCharacterToChat`, built) and agent seating
// (the D60 design's still-unbuilt seat verb, planned for P6) stay on the ungated chat surface (§9 ruling 3:
// multi-CHARACTER rooms + an owner seating its OWN buddy work in every mode).
//
// TOKEN-CARRYING procedures (`previewInvite`/`redeemInvite`) are `.mutation()` even though preview is
// semantically a read: tRPC queries ride GET with the input in the URL, which would put the RAW invite
// token into access logs/history — the `fetchModels` precedent (docs/law/Tier-4-Transport.md Esoteric 9: transport shape
// chosen for the security property, not the read/write semantics). The domain stores only the peppered
// token HASH; these bodies + the `/join/:token` redirect are the token's only transit points.
//
// OUTPUT: every procedure that returns data parses it through a strict canonical schema from
// `@orb/contracts/chat`: `createInviteResultSchema` (the invite view plus the ONE raw token, nothing beside it),
// `invitePreviewSchema` (the pre-membership preview, no roster), `redeemInviteResultSchema` (the joined
// member's `ChatDetail` + own roster row), and `inviteViewSchema` for the host's list. A refused result fails
// the call as an INTERNAL_SERVER_ERROR, and the formatter answers with its fixed unclassified-fault message.
// The ladder logs the parse issues: paths, key names and fixed messages, never a value (zod omits input from
// its issues, and `typeIdSchema` emits a fixed message rather than the id library's echo of the value).

import {
  createInviteResultSchema,
  createInviteSchema,
  handoffOfferSchema,
  invitePreviewSchema,
  inviteViewSchema,
  joinHistoryVisibilitySchema,
  previewInviteSchema,
  redeemInviteSchema,
} from "@orb/contracts/chat";
import { brandedId, ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { strictTwin } from "@orb/kit/zod-schema";
import { z } from "zod";
import { acceptInviteSchema } from "#domain/chat";
import { redeemInviteResultSchema } from "../role-output.ts";
import { multiHumanProcedure, t } from "../trpc.ts";

const createSchema = z.strictObject({
  chatId: typeIdSchema(ID_PREFIX.chat),
  input: createInviteSchema,
});

const revokeSchema = z.strictObject({
  chatId: typeIdSchema(ID_PREFIX.chat),
  inviteId: typeIdSchema(ID_PREFIX.chatInvite),
});

const declineSchema = z.strictObject({ inviteId: typeIdSchema(ID_PREFIX.chatInvite) });

const kickSchema = z.strictObject({
  chatId: typeIdSchema(ID_PREFIX.chat),
  userId: brandedId("UserId"),
});

const chatScopedSchema = z.strictObject({ chatId: typeIdSchema(ID_PREFIX.chat) });

// The nomination + the departing host's OPTIONAL property offer. `offer` absent =
// no offer = the built D64 drop: the wire's DEFAULT is give-nothing, so a client that never learned about the
// arm can never accidentally transfer someone's library.
const nominateSchema = z.strictObject({
  chatId: typeIdSchema(ID_PREFIX.chat),
  userId: brandedId("UserId"),
  offer: handoffOfferSchema.optional(),
});

// The D16 per-member join-history policy write (host-only INSIDE the verb). Belongs on THIS router, not the
// ungated chat surface: it governs what a second HUMAN may read, so it is inert — and refused leak-free — in
// a deployment that cannot seat one (the `kick`/`nominateHostHandoff` shape). The wire enum is the ONE-HOME
// `joinHistoryVisibilitySchema` (`@orb/contracts/chat`), the same tuple the DB column's enum derives from.
const setMemberHistoryVisibilitySchema = z.strictObject({
  chatId: typeIdSchema(ID_PREFIX.chat),
  userId: brandedId("UserId"),
  visibility: joinHistoryVisibilitySchema,
});

export const invitesRouter = t.router({
  // Host mints a share-link or targeted invite; the RAW token returns exactly once (the /join link).
  createInvite: multiHumanProcedure
    .input(createSchema)
    .output(createInviteResultSchema)
    .mutation(({ ctx, input }) => ctx.services.chat.createInvite({ principal: ctx.auth, ...input })),

  // Token-authenticated preview-then-confirm read (a mutation for the token-in-URL reason — header).
  previewInvite: multiHumanProcedure
    .input(previewInviteSchema)
    .output(invitePreviewSchema)
    .mutation(({ ctx, input }) => ctx.services.chat.previewInvite({ principal: ctx.auth, input })),

  // THE one human-join path (the atomic participant-insert chokepoint).
  redeemInvite: multiHumanProcedure
    .input(redeemInviteSchema)
    .output(strictTwin(redeemInviteResultSchema))
    .mutation(({ ctx, input }) => ctx.services.chat.redeemInvite({ principal: ctx.auth, input })),

  // The token-FREE in-app accept of a TARGETED invite by id (the notification→accept loop) — self-authorizing
  // (the invite is bound to `ctx.auth.userId`); a share-link / foreign / spent invite is a leak-free NOT_FOUND.
  acceptInvite: multiHumanProcedure
    .input(acceptInviteSchema)
    .output(strictTwin(redeemInviteResultSchema))
    .mutation(({ ctx, input }) => ctx.services.chat.acceptInvite({ principal: ctx.auth, inviteId: input.inviteId })),

  revokeInvite: multiHumanProcedure
    .output(z.void())
    .input(revokeSchema)
    .mutation(({ ctx, input }) => ctx.services.chat.revokeInvite({ principal: ctx.auth, ...input })),

  // The host-management outstanding-invites read (`InviteView`s; tokens never re-derivable).
  // A genuine `.query()`: unlike preview/redeem there is no raw token in the input or output, so the
  // token-in-URL transport concern (file header) does not apply. Host authority lives INSIDE the verb.
  listInvites: multiHumanProcedure
    .input(chatScopedSchema)
    .output(z.array(inviteViewSchema).readonly())
    .query(({ ctx, input }) => ctx.services.chat.listInvites({ principal: ctx.auth, chatId: input.chatId })),

  declineInvite: multiHumanProcedure
    .output(z.void())
    .input(declineSchema)
    .mutation(({ ctx, input }) => ctx.services.chat.declineInvite({ principal: ctx.auth, inviteId: input.inviteId })),

  // Host removes a HUMAN member (character mute/remove is the ungated chat surface, not here).
  kick: multiHumanProcedure
    .output(z.void())
    .input(kickSchema)
    .mutation(({ ctx, input }) => ctx.services.chat.kick({ principal: ctx.auth, ...input })),

  // Host sets how much of the room's canon one HUMAN member may read (D16). The change takes effect on the
  // target's very NEXT read — the floor is resolved per-call from this column, never cached in a session.
  setMemberHistoryVisibility: multiHumanProcedure
    .output(z.void())
    .input(setMemberHistoryVisibilitySchema)
    .mutation(({ ctx, input }) => ctx.services.chat.setMemberHistoryVisibility({ principal: ctx.auth, ...input })),

  selfLeave: multiHumanProcedure
    .output(z.void())
    .input(chatScopedSchema)
    .mutation(({ ctx, input }) => ctx.services.chat.selfLeave({ principal: ctx.auth, chatId: input.chatId })),

  nominateHostHandoff: multiHumanProcedure
    .output(z.void())
    .input(strictTwin(nominateSchema))
    .mutation(({ ctx, input }) => ctx.services.chat.nominateHostHandoff({ principal: ctx.auth, ...input })),

  acceptHostHandoff: multiHumanProcedure
    .output(z.void())
    .input(chatScopedSchema)
    .mutation(({ ctx, input }) => ctx.services.chat.acceptHostHandoff({ principal: ctx.auth, chatId: input.chatId })),
});
