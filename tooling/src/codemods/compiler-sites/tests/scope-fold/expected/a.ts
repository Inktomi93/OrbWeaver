import { run } from "./run.ts";

export function defaults({ payer = userId }: Options): void {
  run("local", { prompt: "a" });
}

export function loop(): void {
  for (let userId = 0; userId < 1; userId++) {}
  run("local", { prompt: "b" });
}

export function nested({ owner: { funder } }: Options): void {
  run("local", { prompt: "c", funderUserId: funder });
}
