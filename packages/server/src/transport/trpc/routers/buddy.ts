// transport/trpc/routers/buddy — the buddy surface (D60). authed; every procedure acts for its caller only, so it
// takes no target user. Thin: `ctx.services.buddy.<verb>`. The workbench run has no procedure: the buddy's loop is
// its caller, never a user's request.

import { agentActionSchema } from "@orb/contracts/identity";
import { z } from "zod";
import { authedProcedure, t } from "../trpc.ts";

export const buddyRouter = t.router({
  hatch: authedProcedure.output(z.void()).mutation(({ ctx }) => ctx.services.buddy.hatch({ principal: ctx.auth })),
  setGrants: authedProcedure
    .input(z.strictObject({ actions: z.array(agentActionSchema).readonly() }))
    .output(z.void())
    .mutation(({ ctx, input }) => ctx.services.buddy.setGrants({ principal: ctx.auth, actions: input.actions })),
});
