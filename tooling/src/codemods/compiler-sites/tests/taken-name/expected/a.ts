import { run } from "./run.ts";
import { castId as castId2 } from "@orb/kit/ids";

const castId = (value: string): string => value;
run(castId2("openrouter"), { prompt: castId("z") });
