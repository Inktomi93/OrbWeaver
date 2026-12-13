import { securityEvent } from "#foundation/observability";

function getLog(): Logger {
  return root;
}

export function local(ctx: Context): void {
  getLog().info({}, "a local getLog is not the import");
  securityEvent("x", {}, "y", ctx.logger);
}
