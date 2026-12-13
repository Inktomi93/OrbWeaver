import { run } from "./run.ts";

const castId = (value: string): string => value;
run("openrouter", { prompt: castId("z") });
