// transport/trpc/routers/buddy — the buddy surface (D60). authed; every procedure acts for its caller only, so it
// takes no target user. Thin: `ctx.services.buddy.<verb>`.

import { z } from "zod";
import { authedProcedure, t } from "../trpc.ts";

export const buddyRouter = t.router({
  hatch: authedProcedure.output(z.void()).mutation(({ ctx }) => ctx.services.buddy.hatch({ principal: ctx.auth })),
});
