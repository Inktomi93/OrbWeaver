import type { ProviderId } from "@orb/kit/ids";
import { castId } from "@orb/kit/ids";
import { run } from "./run.ts";

export const id: ProviderId = castId("x");
run(castId("openrouter"), { prompt: "y" });
