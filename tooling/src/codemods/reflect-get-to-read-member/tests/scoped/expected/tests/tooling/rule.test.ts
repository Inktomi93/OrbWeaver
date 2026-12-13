import { readMember } from "../../tooling/src/floor/instrument/member.ts";
export const flag = (option: object): unknown => readMember(option, "flag");
