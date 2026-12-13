import type { ProviderId } from "@orb/kit/ids";
import { run } from "./run.ts";
import { castId } from "@orb/kit/ids";

export const id: ProviderId | null = null;
run(castId("openrouter"), { prompt: "y" });
