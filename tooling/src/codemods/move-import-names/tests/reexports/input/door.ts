import { signIn, type Token as T } from "@orb/old";
export { signIn as login, keepMe } from "@orb/old";
export type { Session } from "@orb/old";
export { renamed, type Claims } from "@orb/old";

export const used: T | typeof signIn = signIn;
