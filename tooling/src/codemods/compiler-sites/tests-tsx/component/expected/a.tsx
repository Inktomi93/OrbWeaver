import { run } from "./run.ts";
import { castId } from "@orb/kit/ids";

export function Panel({ funder }: Props): JSX.Element {
  return <button onClick={() => run(castId("openrouter"), { prompt: "go", funderUserId: funder })}>go</button>;
}
