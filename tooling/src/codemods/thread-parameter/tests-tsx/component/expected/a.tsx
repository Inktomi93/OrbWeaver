import { getLog } from "#foundation/observability";

export function Panel({ ctx }: PanelProps): JSX.Element {
  getLog(ctx.logger).info({}, "render");
  return <div onClick={() => getLog(ctx.logger).info({}, "click")}>panel</div>;
}
