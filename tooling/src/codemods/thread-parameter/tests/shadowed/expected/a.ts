import { getLog } from "#foundation/observability";

export function draw(ctx: Context, items: readonly Item[]): void {
  items.forEach(() => {
    const ctx = canvas.getContext("2d");
    getLog().info({}, "the local ctx is a canvas context");
  });
}

export function defaulted({ ctx = fallback }: Partial<Request>, deps: Deps): void {
  getLog(ctx.logger).info({}, "a defaulted binder still binds ctx");
}
