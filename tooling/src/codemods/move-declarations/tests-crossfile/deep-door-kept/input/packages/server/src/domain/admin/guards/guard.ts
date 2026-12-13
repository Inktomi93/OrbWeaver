import { userRoleValue } from "#primitives/role-data/decode";

export const isOwner = (role: string): boolean => userRoleValue(role) === "owner";

export const guarded = 1;
