import { getLog, securityEvent } from "#foundation/observability";

export function buildRouter(deps: RouterDeps) {
  return router({
    send: procedure.mutation(async ({ ctx, input }) => {
      getLog().info({ chatId: input.chatId }, "chat: send");
    }),
    renamed: procedure.query(({ ctx: context }) => {
      getLog().debug({}, "a renamed binder is not ctx, so deps wins");
    }),
    method: {
      run(ctx: StageContext): void {
        getLog().info({}, "method parameter");
      },
    },
    parenthesized: (ctx) => getLog().info({}, "parenthesized arrow parameter"),
    bare: ctx => getLog().info({}, "bare arrow parameter"),
  });
}
