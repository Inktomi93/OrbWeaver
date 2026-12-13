import { run } from "./run.ts";
import { castId } from "@orb/kit/ids";

// run("openrouter", ...) is the old spelling
const note = 'run("openrouter")';
run(castId("openrouter"), { prompt: note });
