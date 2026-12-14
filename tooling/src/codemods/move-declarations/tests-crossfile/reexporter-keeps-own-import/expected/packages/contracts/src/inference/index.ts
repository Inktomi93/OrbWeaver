import { embedDimsOf } from "./capability.ts";

export const twice = (model: string): number => embedDimsOf(model) * 2;
