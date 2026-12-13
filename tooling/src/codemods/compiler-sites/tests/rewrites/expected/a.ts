// Prüfung: a note with non-ASCII text before the first edit.
import { run } from "./run.ts";
import { castId } from "@orb/kit/ids";

export function call(funder: string): void {
  run(castId("openrouter"), {
    prompt: "hi",
    // the consent flag retired
  });
  run(castId("openrouter"), { prompt: "again", funderUserId: funder });
  run("local", { prompt: "untouched", ownerConsented: false });
}
