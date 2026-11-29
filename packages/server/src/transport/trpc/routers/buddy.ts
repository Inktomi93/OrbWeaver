// transport/trpc/routers/buddy — the buddy surface (D60). authed; every procedure acts for its caller only, so it
// takes no target user. Thin: `ctx.services.buddy.<verb>`. The workbench run has no procedure: the buddy's loop is
// its caller, never a user's request.

import { agentActionSchema } from "@orb/contracts/identity";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";
import { BUDDY_SESSION_NAME_MAX } from "#domain/buddy";
import { authedProcedure, t } from "../trpc.ts";

export const buddyRouter = t.router({
  hatch: authedProcedure.output(z.void()).mutation(({ ctx }) => ctx.services.buddy.hatch({ principal: ctx.auth })),
  setGrants: authedProcedure
    .input(z.strictObject({ actions: z.array(agentActionSchema).readonly() }))
    .output(z.void())
    .mutation(({ ctx, input }) => ctx.services.buddy.setGrants({ principal: ctx.auth, actions: input.actions })),
  delete: authedProcedure.output(z.void()).mutation(({ ctx }) => ctx.services.buddy.delete({ principal: ctx.auth })),
  startSession: authedProcedure
    .input(z.strictObject({ name: z.string().trim().min(1).max(BUDDY_SESSION_NAME_MAX) }))
    .mutation(({ ctx, input }) => ctx.services.buddy.startSession({ principal: ctx.auth, name: input.name })),
  listSessions: authedProcedure.query(({ ctx }) => ctx.services.buddy.listSessions({ principal: ctx.auth })),
  deleteSession: authedProcedure
    .input(z.strictObject({ sessionId: typeIdSchema(ID_PREFIX.buddyBranch) }))
    .output(z.void())
    .mutation(({ ctx, input }) => ctx.services.buddy.deleteSession({ principal: ctx.auth, sessionId: input.sessionId })),
});
