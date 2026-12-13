import { getLog, securityEvent } from "#foundation/observability";

export function buildRouter(deps: RouterDeps) {
  return router({
    send: procedure.mutation(async ({ ctx, input }) => {
      getLog(ctx.logger).info({ chatId: input.chatId }, "chat: send");
    }),
    renamed: procedure.query(({ ctx: context }) => {
      getLog(deps.logger).debug({}, "a renamed binder is not ctx, so deps wins");
    }),
    method: {
      run(ctx: StageContext): void {
        getLog(ctx.logger).info({}, "method parameter");
      },
    },
    parenthesized: (ctx) => getLog(ctx.logger).info({}, "parenthesized arrow parameter"),
    bare: ctx => getLog(ctx.logger).info({}, "bare arrow parameter"),
  });
}
