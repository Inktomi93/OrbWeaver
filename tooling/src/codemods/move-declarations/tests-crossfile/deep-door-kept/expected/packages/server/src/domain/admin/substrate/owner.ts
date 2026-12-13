import { userRoleValue } from "#primitives/role-data/decode";

export const isOwner = (role: string): boolean => userRoleValue(role) === "owner";
