import { run } from "./run.ts";
import { castId } from "@orb/kit/ids";

const label = "Größe"; run(castId("openrouter"), { prompt: label });
