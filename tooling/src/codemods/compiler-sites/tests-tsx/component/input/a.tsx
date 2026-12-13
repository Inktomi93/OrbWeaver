import { run } from "./run.ts";

export function Panel({ funder }: Props): JSX.Element {
  return <button onClick={() => run("openrouter", { prompt: "go" })}>go</button>;
}
