import { planRead, rolesRead } from "@orb/contracts/inference";

export const route = (): boolean => rolesRead() && !planRead();
