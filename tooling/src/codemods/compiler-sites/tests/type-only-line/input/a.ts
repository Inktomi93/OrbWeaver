import type { ProviderId } from "@orb/kit/ids";
import { run } from "./run.ts";

export const id: ProviderId | null = null;
run("openrouter", { prompt: "y" });
