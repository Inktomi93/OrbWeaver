// transport/trpc/routers/admin — the user-administration + ops surface (docs/law/Tier-4-Transport.md). Every
// procedure is `adminProcedure` (LAYER-1, owner ∪ admin); the AdminService verbs re-check via
// `requireAdmin`/`requireOwner` (LAYER-2). Thin: validate → `ctx.services.admin.<verb>` → let the typed
// domain error map. The acting `Principal` is threaded as `params.principal` (the verb gates on it).

import { userRoleSchema } from "@orb/contracts/identity";
import { okResultSchema } from "@orb/contracts/rpc";
import { sessionAdminViewSchema } from "@orb/contracts/session";
import { withinHandleLength } from "@orb/kit/handle-key";

import { brandedId, ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";
import { adminUserViewSchema } from "../role-output.ts";
import { adminProcedure, procedureSignal, t } from "../trpc.ts";

export const adminRouter = t.router({
  listUsers: adminProcedure.output(z.array(adminUserViewSchema).readonly()).query(({ ctx }) => ctx.services.admin.listUsers({ principal: ctx.auth })),

  setRole: adminProcedure
    .input(z.strictObject({ userId: brandedId("UserId"), role: userRoleSchema }))
    .output(adminUserViewSchema)
    .mutation(({ ctx, input }) => ctx.services.admin.setRole({ principal: ctx.auth, userId: input.userId, role: input.role })),

  setEnabled: adminProcedure
    .input(z.strictObject({ userId: brandedId("UserId"), enabled: z.boolean() }))
    .output(adminUserViewSchema)
    .mutation(({ ctx, input }) =>
      ctx.services.admin.setEnabled({
        principal: ctx.auth,
        userId: input.userId,
        enabled: input.enabled,
      }),
    ),

  createUser: adminProcedure
    .input(
      z.strictObject({
        handle: brandedId("Handle").refine(withinHandleLength, { message: "handle is too long" }),
        password: z.string().min(1),
        role: userRoleSchema.optional(),
      }),
    )
    .output(adminUserViewSchema)
    .mutation(({ ctx, input }) =>
      ctx.services.admin.createUser({
        principal: ctx.auth,
        handle: input.handle,
        password: input.password,
        ...(input.role !== undefined ? { role: input.role } : {}),
      }),
    ),

  resetPassword: adminProcedure
    .output(okResultSchema)
    .input(z.strictObject({ userId: brandedId("UserId"), password: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      await ctx.services.admin.resetPassword({
        principal: ctx.auth,
        userId: input.userId,
        password: input.password,
      });
      return { ok: true } as const;
    }),

  // B5 — link an existing non-owner human row to a stable SSO subject (the db-surgery-free mode-switch
  // migration). `externalId` is the IdP-stable id (never an email); the verb refuses owner/agent targets and
  // a subject already bound elsewhere (bind-once, spine U1).
  linkSsoIdentity: adminProcedure
    .input(z.strictObject({ userId: brandedId("UserId"), externalId: brandedId("ExternalId") }))
    .output(adminUserViewSchema)
    .mutation(({ ctx, input }) => ctx.services.admin.linkSsoIdentity({ principal: ctx.auth, userId: input.userId, externalId: input.externalId })),

  listSessions: adminProcedure
    .input(z.strictObject({ userId: brandedId("UserId") }))
    .output(z.array(sessionAdminViewSchema).readonly())
    .query(({ ctx, input }) => ctx.services.admin.listSessions({ principal: ctx.auth, userId: input.userId })),

  revokeSession: adminProcedure
    .output(okResultSchema)
    .input(z.strictObject({ sessionId: typeIdSchema(ID_PREFIX.session) }))
    .mutation(async ({ ctx, input }) => {
      await ctx.services.admin.revokeSession({ principal: ctx.auth, sessionId: input.sessionId });
      return { ok: true } as const;
    }),

  // Owner-only at the verb; the confirm is the input, so a call without `confirm: true` never reaches it. The
  // restart bucket in `entry/rate-limit-gate.ts` is durable, so it still counts after the process it ended.
  restart: adminProcedure
    .output(z.strictObject({ restarting: z.literal(true) }))
    .input(z.strictObject({ confirm: z.literal(true), expectedServerInstanceId: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      await ctx.services.admin.restart({ principal: ctx.auth, expectedServerInstanceId: input.expectedServerInstanceId });
      return { restarting: true } as const;
    }),

  revokeUserSessions: adminProcedure
    .output(z.strictObject({ revoked: z.number() }))
    .input(z.strictObject({ userId: brandedId("UserId") }))
    .mutation(({ ctx, input }) => ctx.services.admin.revokeUserSessions({ principal: ctx.auth, userId: input.userId })),

  // The inline single-card embed (adminProcedure, Tier-4 Esoteric item 10: only admins drive the GPU
  // embed engine inline; the bulk path is the admin-only index workload). The producer-ownership
  // check + the embeddings write live behind the AdminService verb (the composed EmbedProducerPort).
  embedCharacterCard: adminProcedure
    .output(okResultSchema)
    .input(z.strictObject({ characterId: typeIdSchema(ID_PREFIX.character) }))
    .mutation(async ({ ctx, input, signal }) => {
      await ctx.services.admin.embedCharacterCard({
        principal: ctx.auth,
        characterId: input.characterId,
        signal: procedureSignal(signal),
      });
      return { ok: true } as const;
    }),
});
