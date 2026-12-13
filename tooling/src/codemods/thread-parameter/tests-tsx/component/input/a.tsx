import { getLog } from "#foundation/observability";

export function Panel({ ctx }: PanelProps): JSX.Element {
  getLog().info({}, "render");
  return <div onClick={() => getLog().info({}, "click")}>panel</div>;
}
