import { signIn } from "@orb/new";
export { keepMe } from "@orb/old";
export type { Session } from "@orb/new";
export { signIn as login, fresh as renamed } from "@orb/new";

export const used = signIn;
