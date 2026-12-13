// Prüfung: a note with non-ASCII text before the first edit.
import { run } from "./run.ts";

export function call(funder: string): void {
  run("openrouter", {
    prompt: "hi",
    // the consent flag retired
    ownerConsented: true,
  });
  run("openrouter", { prompt: "again" });
  run("local", { prompt: "untouched", ownerConsented: false });
}
