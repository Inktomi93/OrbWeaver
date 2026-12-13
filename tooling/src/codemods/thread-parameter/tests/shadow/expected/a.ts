import { getLog } from "#foundation/observability";

export function outer(ctx: Context): void {
  const getLog = (): Logger => root;
  getLog().info({}, "shadowed by a local");
}

export function inner(ctx: Context): void {
  function getLog(): Logger { return root; }
  getLog().info({}, "shadowed by a nested declaration");
}
