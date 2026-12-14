import { planRead } from "@orb/contracts/inference";

export const planned = (): boolean => planRead();
