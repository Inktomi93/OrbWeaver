import { readMember } from "../floor/instrument/member.ts";
export const scope = (option: object): unknown => readMember(option, "scope");
