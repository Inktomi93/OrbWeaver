// `orb/no-role-comparison` through the repository's resolved config: a comparison, switch, membership test or keyed
// lookup whose operand the checker types as a role is refused in the server and the client whatever the operand is
// named, and the identity contracts that encode a role's meaning are the one home (Spine-Identity-and-Auth.md
// invariant 6). A value that only spells a role literal, or a different vocabulary over the same words, is not a role.
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { ESLint, Linter } from "eslint";
import tseslint from "typescript-eslint";
import { beforeAll } from "vitest";
import { resolvedConfig } from "./_eslint-config.ts";
import { programForSource } from "./_typescript-program.ts";

const ROOT = join(import.meta.dirname, "../..");
const RULE = "orb/no-role-comparison";
const PROBES = [
  { path: "packages/server/src/domain/chat/substrate/role-probe.ts", tsconfig: "packages/server/tsconfig.json" },
  { path: "packages/client/src/features/chat/lib/role-probe.ts", tsconfig: "packages/client/tsconfig.json" },
] as const;
interface Probe {
  readonly path: string;
  readonly tsconfig: string;
}
// A program that loads neither role home: the ui package imports no identity contracts.
const UNLOADED_PROBE: Probe = { path: "packages/ui/src/lib/role-probe.ts", tsconfig: "packages/ui/tsconfig.json" };
// The meaning home and the account role chip, each named in eslint.config.ts with its ruling.
const HOMES = ["packages/contracts/src/identity/index.ts", "packages/client/src/components/user-role-status.ts"] as const;
const eslint = new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: ROOT });

// The first config calculation loads the whole repo config; it must not bill to a test's timeout.
beforeAll(async () => {
  await eslint.calculateConfigForFile(join(ROOT, PROBES[0].path));
}, 120_000);

const DECLARATIONS = [
  'import type { GlobalAction, UserRole } from "@orb/contracts/identity";',
  'import { USER_ROLES, isHostRole, roleGrantAction, userRoleChanged as changed, userRoleSatisfies, userRoleSchema } from "@orb/contracts/identity";',
  'import type { ParticipantRole, RoomStanding } from "@orb/kit/message-author";',
  'import { standingOf } from "@orb/kit/message-author";',
  'import type { z } from "zod";',
  "declare const principal: { readonly role: UserRole };",
  "declare const other: { readonly role: UserRole };",
  "declare const seat: { readonly role: ParticipantRole };",
  "declare const room: RoomStanding;",
  "declare const renamed: { readonly standing: UserRole };",
  "type Rank = UserRole;",
  "declare const rank: Rank;",
  "declare const branded: UserRole & { readonly brand: unique symbol };",
  "declare const maybe: { readonly role?: UserRole } | undefined;",
  "declare const nullable: UserRole | null;",
  "declare const wire: z.infer<typeof userRoleSchema>;",
  "declare const action: GlobalAction;",
  'declare const message: { readonly role: "user" | "assistant" | "system" };',
  "declare const named: { readonly role: string };",
  "declare const text: string;",
  "declare const admins: readonly UserRole[];",
  "declare const roleSet: ReadonlySet<UserRole>;",
  "declare const byRole: ReadonlyMap<UserRole, number>;",
  "declare const labels: Readonly<Record<UserRole, string>>;",
  'const OWNER = "owner" as const;',
  'declare const guest: Exclude<UserRole, "owner">;',
  'type Elevated = Extract<UserRole, "owner" | "admin">;',
  "declare const elevated: { readonly role: Elevated };",
  'declare const hosted: Exclude<ParticipantRole, "member">;',
  "export const keep = [USER_ROLES, isHostRole, roleGrantAction, changed, userRoleSatisfies, OWNER, admins, roleSet, byRole, labels, text] as const;",
].join("\n");

async function findings(probe: Probe, body: string, prefix = DECLARATIONS): Promise<number> {
  const fileName = join(ROOT, probe.path);
  const source = `${prefix}\n${body}\n`;
  const config = await resolvedConfig(eslint, fileName);
  const found = new Linter({ cwd: ROOT }).verify(
    source,
    {
      files: ["**/*.ts"],
      plugins: config.plugins,
      languageOptions: {
        parser: tseslint.parser,
        parserOptions: { project: false, projectService: false, programs: [programForSource(ROOT, probe.tsconfig, fileName, source)] },
      },
      rules: { [RULE]: config.rules[RULE] ?? "off" },
    },
    { filename: fileName },
  );
  expect(found, body).not.toContainEqual(expect.objectContaining({ fatal: true }));
  return found.filter(({ ruleId }) => ruleId === RULE).length;
}

test.for([
  ["a strict equality against a literal", 'export const f = (): boolean => principal.role === "owner";', 1],
  ["a literal on the left of an inequality", 'export const f = (): boolean => "admin" !== principal.role;', 1],
  ["a loose equality", 'export const f = (): boolean => principal.role == "user";', 1],
  ["a loose inequality", 'export const f = (): boolean => principal.role != "owner";', 1],
  ["a named constant", "export const f = (): boolean => principal.role === OWNER;", 1],
  ["an imported constant", "export const f = (): boolean => principal.role === USER_ROLES[0];", 1],
  ["another role value", "export const f = (): boolean => principal.role === other.role;", 1],
  ["a renamed field", 'export const f = (): boolean => renamed.standing === "admin";', 1],
  ["an alias", 'export const f = (): boolean => rank === "owner";', 1],
  ["a branded role", 'export const f = (): boolean => branded === "owner";', 1],
  ["an optional role", 'export const f = (): boolean => maybe?.role === "owner";', 1],
  ["a nullable role", 'export const f = (): boolean => nullable === "admin";', 1],
  ["a role inferred from the wire schema", 'export const f = (): boolean => wire === "owner";', 1],
  ["a room role", 'export const f = (): boolean => seat.role === "host";', 1],
  [
    "a room role the kit standing read returns",
    'export const f = (authorUserId: Parameters<typeof standingOf>[0]["authorUserId"]): boolean => standingOf({ authorUserId }, room) === "host";',
    1,
  ],
  ["a role-constrained type parameter", 'export const f = <R extends UserRole>(role: R): boolean => role === "owner";', 1],
  ["a narrowed role", 'export function f(role: UserRole): boolean {\n  if (role !== "user") {\n    return false;\n  }\n  return role === "user";\n}', 2],
  [
    "a switch on a role",
    'export function f(): number {\n  switch (principal.role) {\n    case "owner":\n      return 2;\n    case "admin":\n      return 1;\n    default:\n      return 0;\n  }\n}',
    1,
  ],
  [
    "a role-typed case label",
    "export function f(): number {\n  switch (text) {\n    case principal.role:\n      return 1;\n    default:\n      return 0;\n  }\n}",
    1,
  ],
  ["an array includes", "export const f = (): boolean => admins.includes(principal.role);", 1],
  ["a literal array includes", 'export const f = (): boolean => ["owner", "admin"].includes(rank);', 1],
  ["an indexOf", "export const f = (): number => admins.indexOf(renamed.standing);", 1],
  ["a set membership", "export const f = (): boolean => roleSet.has(principal.role);", 1],
  ["a map membership", "export const f = (): boolean => byRole.has(principal.role);", 1],
  ["a map read keyed by role", "export const f = (): number | undefined => byRole.get(principal.role);", 1],
  ["a role list probed with a role word", 'export const f = (): boolean => admins.includes("owner");', 1],
  ["a role set probed with a role word", 'export const f = (): boolean => roleSet.has("admin");', 1],
  ["a role-keyed map read under a role word", 'export const f = (): number | undefined => byRole.get("owner");', 1],
  [
    "a role record's values probed with a role word",
    'declare const seats: Readonly<Record<string, ParticipantRole>>;\nexport const f = (): boolean => Object.values(seats).includes("host");',
    1,
  ],
  [
    "a walk's mapped roles probed with a role word",
    'declare const roster: readonly { readonly role: ParticipantRole }[];\nexport const f = (): boolean => roster.map((entry) => entry.role).includes("host");',
    1,
  ],
  ["a record lookup keyed by role", "export const f = (): string => labels[principal.role];", 1],
  ["an in test", "export const f = (): boolean => principal.role in labels;", 1],
  ["a role narrowed by Exclude", 'export const f = (): boolean => guest === "admin";', 1],
  ["a role narrowed through an alias", 'export const f = (): boolean => elevated.role === "owner";', 1],
  ["a room role narrowed by Exclude", 'export const f = (): boolean => hosted === "host";', 1],
  ["a narrowed-role type parameter", 'export const f = <R extends Exclude<UserRole, "user">>(role: R): boolean => role === "owner";', 1],
  ["a narrowed role in a membership test", 'export const f = (): boolean => ["admin"].includes(guest);', 1],
  ["a literal handed to userRoleChanged", 'export const f = (): boolean => !changed(principal.role, "owner");', 1],
  ["a role constant handed to userRoleChanged", "export const f = (): boolean => changed(OWNER, principal.role);", 1],
  ["a comparison on a grant action", 'export const f = (): boolean => roleGrantAction(principal.role) === "admin";', 1],
  ["a comparison on a held grant action", 'export function f(): boolean {\n  const gate = roleGrantAction(principal.role);\n  return gate !== "owner";\n}', 1],
  [
    "a switch on a grant action",
    'export function f(): number {\n  switch (roleGrantAction(principal.role)) {\n    case "owner":\n      return 1;\n    default:\n      return 0;\n  }\n}',
    1,
  ],
  ["a restated copy of the role tuple", 'type MyRole = "owner" | "admin" | "user";\nexport const f = (role: MyRole): boolean => role === "owner";', 1],
] as const)("refuses %s", async ([, body, count]) => {
  for (const probe of PROBES) {
    expect(await findings(probe, body), probe.path).toBe(count);
  }
});

test.for([
  ["a message role compared with user", 'export const f = (): boolean => message.role === "user";'],
  ["a plain string that is only named role", 'export const f = (): boolean => named.role === "owner";'],
  ["a global action, a narrower vocabulary over role words", 'export const f = (): boolean => action === "owner";'],
  ["a presence test against undefined", "export const f = (): boolean => maybe?.role === undefined;"],
  ["a presence test against null", "export const f = (): boolean => nullable !== null;"],
  ["the user role predicate", 'export const f = (): boolean => userRoleSatisfies(principal.role, "admin");'],
  ["the room role predicate", "export const f = (): boolean => isHostRole(seat.role);"],
  ["a role passed through unread", "export const f = (): UserRole => principal.role;"],
  ["a plain word list probed with a role word", 'declare const words: readonly string[];\nexport const f = (): boolean => words.includes("owner");'],
  [
    "a message-role list probed with a role word",
    'declare const said: readonly (typeof message.role)[];\nexport const f = (): boolean => said.includes("user");',
  ],
  ["a role change between two read roles", "export const f = (): boolean => changed(principal.role, other.role);"],
  ["a grant action handed to the gate", "export const f = (): GlobalAction => roleGrantAction(principal.role);"],
  [
    "a subset of role words declared on its own",
    'type Pair = "owner" | "admin";\ndeclare const pair: Pair;\nexport const f = (): boolean => pair === "owner";',
  ],
] as const)("passes %s", async ([, body]) => {
  for (const probe of PROBES) {
    expect(await findings(probe, body), probe.path).toBe(0);
  }
});

// The role sets come from the tuples the rule imports, so a program that never loads a role's home still judges a
// restated copy; a rule that read the sets off the program would go quiet here.
test("a program that loads no role home still refuses a restated role", async () => {
  const restated = 'type MyRole = "owner" | "admin" | "user";\nexport const f = (role: MyRole): boolean => role === "owner";';
  const room = 'type Seat = "host" | "member";\nexport const g = (seat: Seat): boolean => seat === "host";';
  expect(await findings(UNLOADED_PROBE, `${restated}\n${room}`, "")).toBe(2);
  expect(await findings(UNLOADED_PROBE, 'type Mood = "calm" | "busy";\nexport const f = (mood: Mood): boolean => mood === "calm";', "")).toBe(0);
});

// A drizzle predicate on a role column, in the server program that loads the real schema and drizzle's operators.
const SQL_PROBE = PROBES[0];
const SQL_DECLARATIONS = [
  'import { HOST_ROLES, OWNER_ROLES } from "@orb/contracts/identity";',
  'import type { UserRole } from "@orb/contracts/identity";',
  'import { PARTICIPANT_ROLES, isHostRole } from "@orb/kit/message-author";',
  'import type { ParticipantRole } from "@orb/kit/message-author";',
  'import { characterBooks, chatParticipants, messages, users } from "@orb/db";',
  'import { eq as same, gt, inArray, ne, notInArray, or, sql as query } from "drizzle-orm";',
  'import { alias } from "drizzle-orm/sqlite-core";',
  'const hostSeat = alias(chatParticipants, "host_seat");',
  "declare const seatRole: ParticipantRole;",
  "declare const userRole: UserRole;",
  'declare const guest: Exclude<UserRole, "owner">;',
  "declare const args: { readonly hostRoles: readonly ParticipantRole[] };",
  "declare const flag: boolean;",
  'const MINE = ["host"] as const;',
  'const HOST = "host";',
  "export const keep = [same, gt, inArray, ne, notInArray, or, query, HOST_ROLES, OWNER_ROLES, PARTICIPANT_ROLES, isHostRole, MINE, HOST] as const;",
].join("\n");

test.for([
  ["a literal", 'export const f = () => same(chatParticipants.role, "host");', 1],
  ["a literal on the left", 'export const f = () => same("owner", users.role);', 1],
  ["a literal through an inequality", 'export const f = () => ne(users.role, "owner");', 1],
  ["a literal through an ordering", 'export const f = () => gt(users.role, "admin");', 1],
  ["a role-typed variable", "export const f = () => same(chatParticipants.role, seatRole);", 1],
  ["a user role-typed variable", "export const f = () => same(users.role, userRole);", 1],
  ["a narrowed role", "export const f = () => same(users.role, guest);", 1],
  ["a const bound to a literal", "export const f = () => same(chatParticipants.role, HOST);", 1],
  ["an inline array of role literals", 'export const f = () => inArray(chatParticipants.role, ["host"]);', 1],
  ["an inline array beside a spread list", 'export const f = () => notInArray(users.role, [...OWNER_ROLES, "admin"]);', 1],
  ["an inline array of role-typed values", "export const f = () => inArray(users.role, [userRole]);", 1],
  ["a const bound to an inline array", "export const f = () => inArray(chatParticipants.role, MINE);", 1],
  ["the bare role tuple", "export const f = () => inArray(chatParticipants.role, PARTICIPANT_ROLES);", 1],
  ["a spread of an inline array", 'export const f = () => notInArray(chatParticipants.role, [...["host"]]);', 1],
  ["a conditional with a spelled branch", 'export const f = () => inArray(chatParticipants.role, flag ? HOST_ROLES : ["host"]);', 1],
  ["a table alias", 'export const f = () => same(hostSeat.role, "host");', 1],
  ["a table alias in a list", 'export const f = () => inArray(hostSeat.role, ["host"]);', 1],
  ["an asserted literal", 'export const f = () => same(chatParticipants.role, "host" as ParticipantRole);', 1],
  ["two sites in one predicate", 'export const f = () => or(same(users.role, "owner"), inArray(chatParticipants.role, ["host"]));', 2],
  ["each element of an inline array", 'export const f = () => or(...["host"].map((role) => same(chatParticipants.role, role)));', 1],
  ["each element of a const bound to an inline array", "export const f = () => or(...MINE.map((role) => same(chatParticipants.role, role)));", 1],
] as const)("refuses a role column handed %s", async ([, body, count]) => {
  expect(await findings(SQL_PROBE, body, SQL_DECLARATIONS)).toBe(count);
});

test.for([
  ["the host list", "export const f = () => inArray(chatParticipants.role, HOST_ROLES);"],
  ["the owner list", "export const f = () => inArray(users.role, OWNER_ROLES);"],
  ["a spread of the owner list", "export const f = () => notInArray(users.role, [...OWNER_ROLES]);"],
  ["a list the kernel hands in", "export const f = () => inArray(chatParticipants.role, args.hostRoles);"],
  ["a filter over the role tuple", "export const f = () => inArray(chatParticipants.role, PARTICIPANT_ROLES.filter(isHostRole));"],
  ["a const bound to a derived list", "const LEADS = PARTICIPANT_ROLES.filter(isHostRole);\nexport const f = () => inArray(hostSeat.role, LEADS);"],
  ["a destructured derived list", "export const f = ({ roles }: { readonly roles: readonly ParticipantRole[] }) => inArray(chatParticipants.role, roles);"],
  ["a conditional over derived lists", "export const f = () => inArray(chatParticipants.role, flag ? HOST_ROLES : args.hostRoles);"],
  ["each element of the host list", "export const f = () => or(...HOST_ROLES.map((role) => same(chatParticipants.role, role)));"],
  ["two role columns compared", "export const f = () => same(hostSeat.role, chatParticipants.role);"],
  ["a message role, not a user or room role", 'export const f = () => same(messages.role, "user");'],
  ["a lorebook role", 'export const f = () => same(characterBooks.role, "primary");'],
] as const)("passes a role column handed %s", async ([, body]) => {
  expect(await findings(SQL_PROBE, body, SQL_DECLARATIONS)).toBe(0);
});

// The same predicate spelled in a raw drizzle `sql` template, under the tag's import alias.
test.for([
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is template source the rule reads.
  ["= with an interpolated literal", "export const f = () => query`${chatParticipants.role} = ${'host'}`;", 1],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is template source the rule reads.
  ["= with a quoted literal", "export const f = () => query`${users.role} = 'owner'`;", 1],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is template source the rule reads.
  ["<> with an interpolated literal", "export const f = () => query`${users.role} <> ${'owner'}`;", 1],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is template source the rule reads.
  ["!= with a quoted literal", "export const f = () => query`${chatParticipants.role} != 'host'`;", 1],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is template source the rule reads.
  ["IN with a quoted list", "export const f = () => query`${chatParticipants.role} IN ('host')`;", 1],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is template source the rule reads.
  ["not in with an interpolated literal", "export const f = () => query`${users.role} not in (${'owner'}, ${'admin'})`;", 1],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is template source the rule reads.
  ["a literal on the left", "export const f = () => query`'owner' = ${users.role}`;", 1],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is template source the rule reads.
  ["an interpolated literal on the left", "export const f = () => query`${'host'} = ${chatParticipants.role}`;", 1],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is template source the rule reads.
  ["a const bound to a literal", "export const f = () => query`${chatParticipants.role} = ${HOST}`;", 1],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is template source the rule reads.
  ["a table alias", "export const f = () => query`${hostSeat.role}='host'`;", 1],
  // A role a loader read is refused here as it is beside a drizzle comparison.
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is template source the rule reads.
  ["a role read earlier", "export const f = () => query`${chatParticipants.role} = ${seatRole}`;", 1],
  [
    "a gate inside a larger predicate",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is template source the rule reads.
    "export const f = () => query`exists (select 1 where ${chatParticipants.kind} = ${'human'} and ${chatParticipants.role} = ${'host'})`;",
    1,
  ],
] as const)("refuses a raw sql template that compares a role column with %s", async ([, body, count]) => {
  expect(await findings(SQL_PROBE, body, SQL_DECLARATIONS)).toBe(count);
});

test.for([
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is template source the rule reads.
  ["a derived list embedded as a predicate", "export const f = () => query`exists (select 1 where ${inArray(chatParticipants.role, HOST_ROLES)})`;"],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is template source the rule reads.
  ["an imported role list", "export const f = () => query`${users.role} in ${OWNER_ROLES}`;"],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is template source the rule reads.
  ["a non-role column with a quoted role word", "export const f = () => query`${messages.role} = 'user'`;"],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is template source the rule reads.
  ["a non-role column with an interpolated role word", "export const f = () => query`${messages.role} = ${'user'}`;"],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is template source the rule reads.
  ["a role column selected, not compared", "export const f = () => query`select ${users.role}, 'owner' as label`;"],
] as const)("passes a raw sql template with %s", async ([, body]) => {
  expect(await findings(SQL_PROBE, body, SQL_DECLARATIONS)).toBe(0);
});

test("only the named homes may compare a role", async () => {
  for (const home of HOMES) {
    expect((await resolvedConfig(eslint, join(ROOT, home))).rules[RULE], home).toBeUndefined();
  }
  for (const probe of PROBES) {
    expect((await resolvedConfig(eslint, join(ROOT, probe.path))).rules[RULE]).toEqual([2]);
  }
});
