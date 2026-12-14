import { embedDimsOf } from "./dims.ts";

export { embedDimsOf } from "./dims.ts";

export const twice = (model: string): number => embedDimsOf(model) * 2;
