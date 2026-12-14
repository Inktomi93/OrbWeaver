import { planRead } from "../plan/reads.ts";
import { rolesRead } from "./reads.ts";

export const route = (): boolean => rolesRead() && !planRead();
