import { run } from "./run.ts";

export function early(): void {
  const userId = "u1";
  run("local", { prompt: "a", funderUserId: userId });
}

export function late(): void {
  run("local", { prompt: "b" });
  const userId = "u2";
  void userId;
}

export function sibling(): void {
  run("local", { prompt: "c" });
}

function other(funder: string): string {
  return funder;
}
void other;
