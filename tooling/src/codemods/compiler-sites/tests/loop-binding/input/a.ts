import { run } from "./run.ts";

export function each(ids: readonly string[]): void {
  for (const userId of ids) {
    run("local", { prompt: "d" });
  }
  run("local", { prompt: "e" });
}
