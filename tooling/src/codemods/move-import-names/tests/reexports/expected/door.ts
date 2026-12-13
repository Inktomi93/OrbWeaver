import { signIn, type Token as T } from "@orb/new";
export { keepMe } from "@orb/old";
export type { Session } from "@orb/new";
export { signIn as login, fresh as renamed, type Claims } from "@orb/new";

export const used: T | typeof signIn = signIn;
