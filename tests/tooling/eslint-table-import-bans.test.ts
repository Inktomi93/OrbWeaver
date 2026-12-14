// Exercise the effective native identity-root and vector-substrate boundaries through the real flat config.
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { ESLint, Linter } from "eslint";
import tseslint from "typescript-eslint";
import { MESSAGE_TEXT_CAPPED_COLUMNS } from "#contracts/chat/messages.ts";
import { VECTOR_TABLES } from "../../tooling/src/eslint/security-policy.ts";
import { resolvedConfig } from "./_eslint-config.ts";
import { scaledBudget } from "./_load-budget.ts";

const ROOT = join(import.meta.dirname, "../..");
// The first effective-config read loads the whole flat config.
const CONFIG_TIMEOUT = { timeout: scaledBudget(120_000) };
const eslint = new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: ROOT });
const USERS = "orb/no-direct-users-read";
const USERS_REEXPORT = "orb/no-direct-users-read-reexport";
const VECTOR = "orb/vector-scope-derived";
const VECTOR_REEXPORT = "orb/vector-scope-derived-reexport";
const VECTOR_WRITE = "orb/vector-scope-derived-write";
const VECTOR_COSINE = "orb/vector-scope-derived-cosine";
const INBOX = "orb/notifications-inbox-owner";
const SETTINGS_KV = "orb/settings-kv-owner";
const INBOX_REEXPORT = "orb/notifications-inbox-owner-reexport";
const SETTINGS_KV_REEXPORT = "orb/settings-kv-owner-reexport";
const CANON_TEXT = "orb/canon-text-write";
const RULES = [
  USERS,
  USERS_REEXPORT,
  VECTOR,
  VECTOR_REEXPORT,
  VECTOR_WRITE,
  VECTOR_COSINE,
  INBOX,
  SETTINGS_KV,
  INBOX_REEXPORT,
  SETTINGS_KV_REEXPORT,
  CANON_TEXT,
] as const;
type Rule = (typeof RULES)[number];
type Row = readonly [path: string, source: string, expected: Partial<Record<Rule, number>>];

async function counts(path: string, source: string): Promise<ReadonlyMap<Rule, number>> {
  const config = await resolvedConfig(eslint, join(ROOT, path));
  expect(config, path).toBeDefined();
  const rules = Object.fromEntries(RULES.flatMap((rule) => (config.rules[rule] === undefined ? [] : [[rule, config.rules[rule]]])));
  const messages = new Linter().verify(
    source,
    {
      files: ["**/*.{ts,tsx}"],
      languageOptions: { parser: tseslint.parser, parserOptions: { project: false, projectService: false, ecmaFeatures: { jsx: true } } },
      plugins: config.plugins,
      rules,
    },
    { filename: path },
  );
  expect(messages, source).not.toContainEqual(expect.objectContaining({ fatal: true }));
  return new Map(RULES.map((rule) => [rule, messages.filter((message) => message.ruleId === rule).length]));
}

/** Each row's counts beside its expected counts, over `focus` (every rule unless named), for one assertion. */
async function verdicts(rows: readonly Row[], focus: readonly Rule[] = RULES): Promise<{ actual: unknown[]; expected: unknown[] }> {
  const actual: unknown[] = [];
  for (const [path, source] of rows) {
    const found = await counts(path, source);
    actual.push({ path, source, counts: Object.fromEntries(focus.map((rule) => [rule, found.get(rule)])) });
  }
  const expected = rows.map(([path, source, want]) => ({ path, source, counts: Object.fromEntries(focus.map((rule) => [rule, want[rule] ?? 0])) }));
  return { actual, expected };
}

// Each row is one of the retired gate's own descriptor rows, with the native verdict of every rule.
const USERS_SCHEMA = "../../../../db/src/schema/users.ts";
const USERS_GATE_ROWS: readonly Row[] = [
  ["packages/server/src/entry/boot/identity.ts", `import { users } from "${USERS_SCHEMA}";\nexport const identity = users;\n`, { [USERS]: 1 }],
  ["packages/server/src/entry/compose/identity.ts", `import { users as root } from "${USERS_SCHEMA}";\nexport const identity = root;\n`, { [USERS]: 1 }],
  [
    "packages/server/src/entry/auth/identity.ts",
    `import * as schema from "${USERS_SCHEMA}";\nexport const identity = schema["users"];\n`,
    { [USERS]: 1, [VECTOR]: 1, [VECTOR_WRITE]: 1, [INBOX]: 1, [SETTINGS_KV]: 1, [CANON_TEXT]: 1 },
  ],
  ["packages/server/src/domain/billing/x.ts", `import { users } from "${USERS_SCHEMA}";\nexport const u = users;\n`, { [USERS]: 1 }],
  ["packages/server/src/domain/billing/barrel.ts", 'import { users } from "../../../../db/src/index.ts";\nexport const u = users;\n', { [USERS]: 1 }],
  [
    "packages/server/src/domain/billing/ns.ts",
    `import * as schema from "${USERS_SCHEMA}";\nexport const u = schema.users;\n`,
    { [USERS]: 1, [VECTOR]: 1, [VECTOR_WRITE]: 1, [INBOX]: 1, [SETTINGS_KV]: 1, [CANON_TEXT]: 1 },
  ],
  [
    "packages/server/src/domain/billing/bracket.ts",
    `import * as schema from "${USERS_SCHEMA}";\nexport const u = schema["users"];\n`,
    { [USERS]: 1, [VECTOR]: 1, [VECTOR_WRITE]: 1, [INBOX]: 1, [SETTINGS_KV]: 1, [CANON_TEXT]: 1 },
  ],
  [
    "packages/server/src/domain/billing/twice.ts",
    `import { users } from "${USERS_SCHEMA}";\nexport const a = users;\nexport const b = users;\n`,
    { [USERS]: 1 },
  ],
  // The import door reads only `@orb/db` and the schema modules: a same-named binding of another module is no table, and a
  // module that launders the table must import it through one of those doors first.
  ["packages/server/src/domain/billing/unreadable.ts", 'import { users } from "./missing-barrel.ts";\nexport const u = users;\n', {}],
  ["packages/server/src/entry/boot/secrets.ts", `import { sessions } from "${USERS_SCHEMA}";\nexport const dependency = sessions;\n`, {}],
  ["packages/server/src/domain/billing/y.ts", `import { messages } from "${USERS_SCHEMA}";\nexport const m = messages;\n`, {}],
  ["packages/server/src/domain/billing/local.ts", "const schema = { users: 1 };\nexport const u = schema.users;\n", {}],
  ["packages/server/src/domain/billing/import-foreign.ts", 'import { users } from "./foreign.ts";\nexport const u = users;\n', {}],
  ["packages/server/src/domain/billing/foreign.ts", "export const users = { name: 'not the table' };\nexport const u = users;\n", {}],
  ["packages/server/src/domain/billing/renamed.ts", 'import { identityRoot } from "../../../../db/src/barrel.ts";\nexport const u = identityRoot;\n', {}],
];

test("the retired no-direct-users-read descriptor rows hold through the native rules", CONFIG_TIMEOUT, async () => {
  const { actual, expected } = await verdicts(USERS_GATE_ROWS);
  expect(actual).toEqual(expected);
});

test("only sessions and admin name the users identity root, through any import door", CONFIG_TIMEOUT, async () => {
  const rows: Row[] = [];
  for (const path of [
    "packages/server/src/domain/billing/x.ts",
    "packages/server/src/domain/chat/persistence/x.ts",
    "packages/server/src/entry/boot/identity.ts",
    "packages/server/src/entry/compose/identity.ts",
    "packages/server/src/entry/auth/identity.tsx",
    "packages/server/src/domain/billing/probe.gen.ts",
    "packages/server/src/foundation/observability/debug/x.ts",
  ]) {
    for (const source of [
      'import { users } from "@orb/db";\nexport const u = users;',
      'import { users as root } from "@orb/db";\nexport const u = root;',
      'import type { users } from "@orb/db";\nexport type U = typeof users;',
      'import { "users" as root } from "@orb/db";\nexport const u = root;',
      'import { users } from "@orb/db/schema";\nexport const u = users;',
      'import * as schema from "@orb/db";\nexport const u = schema.users;',
      'export const load = async () => (await import("@orb/db")).users;',
      'export const load = async () => (await import("../../../../db/src/schema/users.ts")).users;',
      'export * from "@orb/db";',
      'export * as schema from "@orb/db";',
      'export * from "../../../../db/src/schema/users.ts";',
      'export { users } from "@orb/db";',
      'export { users as identityRoot } from "@orb/db";',
    ]) {
      rows.push([path, source, { [USERS]: 1 }]);
    }
    // The local re-export is the re-export rule's; this rule refuses the import once.
    rows.push([path, 'import { users } from "@orb/db";\nexport { users };', { [USERS]: 1 }]);
    for (const source of [
      'import { users } from "./foreign.ts";\nexport const u = users;',
      'import { sessions } from "@orb/db";\nexport const dependency = sessions;',
      'import { DATA_LAYOUT_DIRS } from "#foundation/data-layout";\nexport const dir = DATA_LAYOUT_DIRS.users;',
      "// users is read only by sessions and admin\nexport const note = 'users';",
    ]) {
      rows.push([path, source, {}]);
    }
  }
  for (const path of [
    "packages/server/src/domain/sessions/persistence/users.ts",
    "packages/server/src/domain/sessions/verbs/validate.ts",
    "packages/server/src/domain/admin/verbs/set-role.ts",
    "packages/server/src/domain/admin/persistence/queries.ts",
    "packages/server/src/foundation/observability/debug/inspect/stats.ts",
    "packages/server/src/transport/trpc/probe.ts",
    "tests/server/domain/admin/probe.int.test.ts",
  ]) {
    rows.push([path, 'import { users } from "@orb/db";\nexport const u = users;', {}]);
  }
  const { actual, expected } = await verdicts(rows, [USERS]);
  expect(actual).toEqual(expected);
});

test("no server module re-exports the identity root, including its two owning domains", CONFIG_TIMEOUT, async () => {
  const rows: Row[] = [];
  for (const path of [
    "packages/server/src/domain/sessions/index.ts",
    "packages/server/src/domain/admin/persistence/queries.ts",
    "packages/server/src/domain/billing/x.ts",
    "packages/server/src/foundation/observability/debug/inspect/stats.ts",
  ]) {
    for (const source of [
      'export { users } from "@orb/db";',
      'import { users } from "@orb/db";\nexport { users as identityRoot };',
      'export * from "@orb/db";',
      'export * from "../../../db/src/schema/users.ts";',
    ]) {
      rows.push([path, source, { [USERS_REEXPORT]: 1 }]);
    }
    rows.push([path, 'import { users } from "@orb/db";\nexport const u = users;', {}]);
  }
  rows.push(["tests/server/domain/admin/probe.int.test.ts", 'export { users } from "@orb/db";', {}]);
  const { actual, expected } = await verdicts(rows, [USERS_REEXPORT]);
  expect(actual).toEqual(expected);
});

const VECTOR_SCHEMA = "../../../../db/src/schema/embeddings.ts";
const HOME_SCHEMA = "../../../../../db/src/schema/embeddings.ts";
const VECTOR_GATE_ROWS: readonly Row[] = [
  // Outside embeddings persistence a rebound table also reds the write rule: a renamed binding escapes the write position.
  [
    "packages/server/src/domain/hub/x.ts",
    `import { chatDigests } from "${VECTOR_SCHEMA}";\nexport const t = chatDigests;\n`,
    { [VECTOR]: 1, [VECTOR_WRITE]: 1 },
  ],
  [
    "packages/server/src/domain/hub/namespace-write.ts",
    `import * as schema from "${VECTOR_SCHEMA}";\nexport const w = (db: { insert: (t: unknown) => void }): void => db.insert(schema.chatDigests);\n`,
    { [USERS]: 1, [VECTOR]: 1, [VECTOR_WRITE]: 2, [INBOX]: 1, [SETTINGS_KV]: 1, [CANON_TEXT]: 1 },
  ],
  [
    "packages/server/src/domain/hub/bracket-write.ts",
    `import * as schema from "${VECTOR_SCHEMA}";\nexport const w = (db: Record<string, (t: unknown) => void>): void => db["insert"](schema["chatDigests"]);\n`,
    { [USERS]: 1, [VECTOR]: 1, [VECTOR_WRITE]: 2, [INBOX]: 1, [SETTINGS_KV]: 1, [CANON_TEXT]: 1 },
  ],
  [
    "packages/server/src/domain/search/persistence/aliased-write.ts",
    `import { chatDigests as table } from "${HOME_SCHEMA}";\nexport const w = (db: { insert: (t: unknown) => void }): void => db.insert(table);\n`,
    { [VECTOR_WRITE]: 1 },
  ],
  // The retired gate admitted the home's re-export and refused only its importer; both are refused now.
  ["packages/server/src/domain/embeddings/persistence/reexport.ts", `export { chatDigests } from "${HOME_SCHEMA}";\n`, { [VECTOR_REEXPORT]: 1 }],
  [
    "packages/server/src/domain/hub/via-reexport.ts",
    'import { chatDigests } from "../embeddings/persistence/reexport.ts";\nexport const t = chatDigests;\n',
    { [VECTOR_WRITE]: 1 },
  ],
  ["packages/server/src/domain/hub/y.ts", 'export const q = "SELECT vector_distance_cos(a, b)";\n', { [VECTOR_COSINE]: 1 }],
  ["packages/server/src/domain/hub/unreadable.ts", 'import { chatDigests } from "./missing.ts";\nexport const t = chatDigests;\n', { [VECTOR_WRITE]: 1 }],
  [
    "packages/server/src/domain/hub/bracket-cosine.ts",
    'export const q = (db: Record<string, (a: unknown, b: unknown) => unknown>): unknown => db["vector_distance_cos"](1, 2);\n',
    { [VECTOR_COSINE]: 1 },
  ],
  [
    "packages/server/src/domain/search/persistence/unreadable-write.ts",
    'import { chatDigests } from "./missing.ts";\nexport const w = (db: { insert: (t: unknown) => void }): void => db.insert(chatDigests);\n',
    { [VECTOR_WRITE]: 1 },
  ],
  ["packages/server/src/domain/hub/local-bag.ts", "const bag = { chatDigests: 1 };\nexport const n = bag.chatDigests;\n", {}],
  [
    "packages/server/src/domain/embeddings/persistence/store.ts",
    `import { chatDigests } from "${HOME_SCHEMA}";\nexport const w = (db: { insert: (t: unknown) => void }): void => db.insert(chatDigests);\n`,
    {},
  ],
  [
    "packages/server/src/domain/embeddings/persistence/aliased-store.ts",
    `import { chatDigests as table } from "${HOME_SCHEMA}";\nexport const w = (db: { insert: (t: unknown) => void }): void => db.insert(table);\n`,
    {},
  ],
  ["packages/server/src/domain/hub/lib/local-digests.ts", 'export const chatDigests = { label: "an in-RAM digest cache" };\n', {}],
  // A same-named export of another module passes the import door; the write rule still refuses the rebinding by name.
  [
    "packages/server/src/domain/hub/foreign.ts",
    'import { chatDigests } from "./lib/local-digests.ts";\nexport const t = chatDigests;\n',
    { [VECTOR_WRITE]: 1 },
  ],
  ["packages/server/src/domain/search/persistence/cosine.ts", 'export const q = "SELECT vector_distance_cos(a, b)";\n', {}],
  ["packages/server/src/domain/hub/z.ts", "// vector_distance_cos is search's — cited in a comment\nexport const x = 1;\n", {}],
  // The retired positioned waiver is not honoured; a reviewed site states its reason in the native directive.
  [
    "packages/server/src/domain/hub/waived.ts",
    `// @orb-waive vector-scope-derived(chatDigests): a one-off migration read.\nimport { chatDigests } from "${VECTOR_SCHEMA}";\nexport const t = chatDigests;\n`,
    { [VECTOR]: 1, [VECTOR_WRITE]: 1 },
  ],
  [
    "packages/server/src/domain/hub/disabled.ts",
    `// eslint-disable-next-line orb/vector-scope-derived -- a one-off migration read\nimport { chatDigests } from "${VECTOR_SCHEMA}";\nexport const column = chatDigests.id;\n`,
    {},
  ],
  [
    "packages/server/src/domain/chat/memory/persistence/digests.ts",
    'import { chatDigests } from "../../../../../../db/src/schema/embeddings.ts";\nexport const t = chatDigests;\n',
    { [VECTOR_WRITE]: 1 },
  ],
  [
    "packages/server/src/domain/discovery/persistence/near-duplicates.ts",
    `import { chatDigests } from "${HOME_SCHEMA}";\nexport const t = chatDigests;\n`,
    { [VECTOR_WRITE]: 1 },
  ],
  [
    "packages/server/src/foundation/observability/debug/inspect/vectors.ts",
    `import { chatDigests } from "${HOME_SCHEMA}";\nexport const t = chatDigests;\n`,
    { [VECTOR_WRITE]: 1 },
  ],
  // Only the DB probes under debug/inspect hold the read role; the rest of debug/ is refused.
  [
    "packages/server/src/foundation/observability/debug/vectors.ts",
    `import { chatDigests } from "${HOME_SCHEMA}";\nexport const column = chatDigests.id;\n`,
    { [VECTOR]: 1 },
  ],
  // The import homes name the table without rebinding it.
  [
    "packages/server/src/domain/chat/memory/persistence/digest-ids.ts",
    'import { chatDigests } from "../../../../../../db/src/schema/embeddings.ts";\nexport const column = chatDigests.id;\n',
    {},
  ],
  [
    "packages/server/src/domain/discovery/persistence/digest-ids.ts",
    `import { chatDigests } from "${HOME_SCHEMA}";\nexport const column = chatDigests.id;\n`,
    {},
  ],
  [
    "packages/server/src/foundation/observability/debug/inspect/digest-ids.ts",
    `import { chatDigests } from "${HOME_SCHEMA}";\nexport const column = chatDigests.id;\n`,
    {},
  ],
  [
    "packages/server/src/domain/search/persistence/upsert.ts",
    `import { chatDigests } from "${HOME_SCHEMA}";\nexport const w = (db: { upsert: (t: unknown) => void }): void => db.upsert(chatDigests);\n`,
    {},
  ],
  [
    "packages/server/src/domain/search/persistence/unreadable-other.ts",
    'import { chatSummaries } from "./missing.ts";\nexport const w = (db: { insert: (t: unknown) => void }): void => db.insert(chatSummaries);\n',
    {},
  ],
  // The retired gate acquitted a local const spelled like a table; the name-based write position refuses it.
  [
    "packages/server/src/domain/search/persistence/local-table.ts",
    "const chatDigests = { rows: [] as readonly unknown[] };\nexport const w = (db: { insert: (t: unknown) => void }): void => db.insert(chatDigests);\n",
    { [VECTOR_WRITE]: 1 },
  ],
];

test("the retired vector-scope-derived descriptor rows hold through the native rules", CONFIG_TIMEOUT, async () => {
  const { actual, expected } = await verdicts(VECTOR_GATE_ROWS);
  expect(actual).toEqual(expected);
});

test("a vector table is named only by its import-role roots, through any import door", CONFIG_TIMEOUT, async () => {
  const rows: Row[] = [];
  for (const path of [
    "packages/server/src/domain/hub/x.ts",
    "packages/server/src/domain/search/verbs/x.ts",
    "packages/server/src/domain/chat/memory/x.ts",
    "packages/server/src/transport/trpc/x.ts",
    "packages/server/src/entry/compose/x.ts",
    "packages/server/src/domain/hub/probe.gen.ts",
  ]) {
    for (const table of VECTOR_TABLES) {
      for (const source of [
        `import { ${table} } from "@orb/db";\nexport const t = ${table};`,
        `import { ${table} as t } from "@orb/db";\nexport const x = t;`,
        `import type { ${table} } from "@orb/db";\nexport type T = typeof ${table};`,
        `import { "${table}" as t } from "@orb/db";\nexport const x = t;`,
      ]) {
        rows.push([path, source, { [VECTOR]: 1 }]);
      }
      // Another module's binding of the name is no import door; a re-export home that launders the table is refused at
      // its own re-export.
      for (const source of [
        `import { ${table} } from "./missing.ts";\nexport const t = ${table};`,
        `import { ${table} } from "../embeddings/persistence/reexport.ts";\nexport const t = ${table};`,
      ]) {
        rows.push([path, source, {}]);
      }
      rows.push([path, `export { ${table} } from "@orb/db";`, { [VECTOR]: 1, [VECTOR_REEXPORT]: 1 }]);
      rows.push([path, `export { ${table} as renamed } from "../embeddings/persistence/reexport.ts";`, { [VECTOR_REEXPORT]: 1 }]);
    }
    for (const source of [
      'import * as schema from "@orb/db";\nexport const t = schema.chatDigests;',
      'import * as schema from "@orb/db";\nexport const t = schema["chatDigests"];',
      'export const load = async () => (await import("@orb/db")).chatDigests;',
    ]) {
      rows.push([path, source, { [VECTOR]: 1 }]);
    }
    for (const source of [
      "const bag = { chatDigests: 1 };\nexport const n = bag.chatDigests;",
      'import { chatSummaries } from "@orb/db";\nexport const t = chatSummaries;',
      'import { embedGenerations } from "@orb/db";\nexport const t = embedGenerations;',
    ]) {
      rows.push([path, source, {}]);
    }
  }
  for (const path of [
    "packages/server/src/domain/embeddings/persistence/queries.ts",
    "packages/server/src/domain/embeddings/verbs/x.ts",
    "packages/server/src/domain/search/persistence/nearest.ts",
    "packages/server/src/domain/chat/memory/persistence/digests.ts",
    "packages/server/src/domain/discovery/persistence/near-duplicates.ts",
    "packages/server/src/foundation/observability/debug/inspect/vectors.ts",
    "packages/client/src/features/probe.ts",
    "tests/server/domain/search/probe.int.test.ts",
  ]) {
    rows.push([path, 'import { chatDigests } from "@orb/db";\nexport const t = chatDigests;', {}]);
  }
  for (const path of ["packages/server/src/domain/embeddings/index.ts", "packages/server/src/domain/search/persistence/nearest.ts"]) {
    rows.push([path, 'export { chatDigests } from "@orb/db";', { [VECTOR_REEXPORT]: 1 }]);
    rows.push([path, 'export * from "@orb/db";', { [VECTOR_REEXPORT]: 1 }]);
  }
  const { actual, expected } = await verdicts(rows, [VECTOR, VECTOR_REEXPORT]);
  expect(actual).toEqual(expected);
});

test("only embeddings persistence writes a vector table, whatever the receiver or binding spelling", CONFIG_TIMEOUT, async () => {
  const rows: Row[] = [];
  for (const path of [
    "packages/server/src/domain/hub/x.ts",
    "packages/server/src/domain/search/persistence/x.ts",
    "packages/server/src/domain/chat/memory/persistence/x.ts",
    "packages/server/src/domain/discovery/persistence/x.ts",
    "packages/server/src/foundation/observability/debug/inspect/x.ts",
    "packages/server/src/domain/embeddings/verbs/x.ts",
  ]) {
    for (const table of VECTOR_TABLES) {
      for (const source of [
        `export const w = (db: D) => db.insert(${table});`,
        `export const w = (tx: D) => tx.update(${table}).set({});`,
        `export const w = (ctx: C) => ctx.db.delete(${table});`,
        `export const w = (db: D) => db?.insert(${table});`,
        `export const w = (db: D) => db["insert"](${table});`,
        `const KEY = "insert";\nexport const w = (db: D) => db[KEY](${table});`,
        `export const w = (db: D) => db.insert(schema.${table});`,
        `export const w = (db: D) => db["delete"](schema["${table}"]);`,
        `export const w = (db: D) => db.insert(${table} as never);`,
        `import { ${table} as table } from "@orb/db";\nexport const w = (db: D) => db.insert(table);`,
        `export const table = ${table};`,
        `export const table = ${table} as never;`,
        `let table: unknown;\ntable = ${table};`,
      ]) {
        rows.push([path, source, { [VECTOR_WRITE]: 1 }]);
      }
    }
    for (const source of [
      'import * as schema from "@orb/db";\nexport const t = schema;',
      'export const load = async () => await import("@orb/db");',
      'export * from "../../../../db/src/schema/embeddings.ts";',
    ]) {
      rows.push([path, source, { [VECTOR_WRITE]: 1 }]);
    }
    for (const source of [
      "export const w = (db: D) => db.upsert(chatDigests);",
      "export const w = (db: D) => db.insert(chatSummaries);",
      "export const r = (db: D) => db.select().from(chatDigests);",
      "export const r = (db: D) => db.select().from(chatDigests).innerJoin(chatSegments, on);",
      'import { chatDigests } from "@orb/db";\nexport const r = (db: D) => db.select({ id: chatDigests.id }).from(chatDigests);',
    ]) {
      rows.push([path, source, {}]);
    }
  }
  for (const path of ["packages/server/src/domain/embeddings/persistence/queries.ts", "packages/inference/src/probe.ts"]) {
    rows.push([path, 'import { chatDigests as table } from "@orb/db";\nexport const w = (db: D) => db.insert(table).values(chatDigests);', {}]);
  }
  const { actual, expected } = await verdicts(rows, [VECTOR_WRITE]);
  expect(actual).toEqual(expected);
});

// Each single-writer table: its rule, the table's export name, the one persistence home that may name it, and a
// table of the same package the rule leaves alone.
const DEBUG_PROBE = "packages/server/src/foundation/observability/debug/inspect/x.ts";
// The last field is the files that may also read the table: the debug DB probes count the inbox's rows.
const SINGLE_WRITER_TABLES = [
  [INBOX, INBOX_REEXPORT, "notifications", "packages/server/src/domain/notifications/persistence/queries.ts", "auditLogs", [DEBUG_PROBE]],
  [SETTINGS_KV, SETTINGS_KV_REEXPORT, "settings", "packages/server/src/domain/settings/persistence/kv.ts", "userSettings", []],
] as const;

test("only its own persistence names the inbox or the settings key-value table, through any import door", CONFIG_TIMEOUT, async () => {
  for (const [rule, reexport, table, home, neighbour, readers] of SINGLE_WRITER_TABLES) {
    const rows: Row[] = [];
    for (const path of [
      "packages/server/src/domain/chat/verbs/x.ts",
      "packages/server/src/domain/notifications/verbs/x.ts",
      "packages/server/src/domain/settings/verbs/x.ts",
      "packages/server/src/entry/compose/x.ts",
      "packages/server/src/foundation/observability/debug/x.ts",
      ...(readers.length === 0 ? [DEBUG_PROBE] : []),
    ]) {
      for (const source of [
        `import { ${table} } from "@orb/db";\nexport const t = ${table};`,
        `import { ${table} as t } from "@orb/db";\nexport const x = t;`,
        `import type { ${table} } from "@orb/db";\nexport type T = typeof ${table};`,
        `import { "${table}" as t } from "@orb/db";\nexport const x = t;`,
        `import { ${table} } from "@orb/db/schema";\nexport const t = ${table};`,
        'import * as schema from "@orb/db";\nexport const t = schema;',
        'export const load = async () => await import("@orb/db");',
      ]) {
        rows.push([path, source, { [rule]: 1 }]);
      }
      rows.push([path, `export { ${table} } from "@orb/db";`, { [rule]: 1, [reexport]: 1 }]);
      rows.push([path, `import { ${neighbour} } from "@orb/db";\nexport const t = ${neighbour};`, {}]);
      // A binding of the table's name that is not the table passes: the doors read only `@orb/db` and the schema modules.
      rows.push([path, `const ${table} = { rows: 1 };\nexport const n = ${table}.rows;`, {}]);
      rows.push([path, `import { ${table} } from "./local-${table}.ts";\nexport const n = ${table};`, {}]);
    }
    // The home names its table and is refused only for re-exporting it.
    rows.push([home, `export { ${table} } from "@orb/db";`, { [reexport]: 1 }]);
    for (const path of [home, ...readers, "packages/client/src/features/probe.ts", "tests/server/domain/probe.int.test.ts"]) {
      rows.push([path, `import { ${table} } from "@orb/db";\nexport const t = ${table};`, {}]);
    }
    const { actual, expected } = await verdicts(rows, [rule, reexport]);
    expect(actual).toEqual(expected);
  }
});

test("top-k cosine SQL is spelled only in search persistence", CONFIG_TIMEOUT, async () => {
  const rows: Row[] = [];
  for (const path of [
    "packages/server/src/domain/hub/y.ts",
    "packages/server/src/domain/discovery/persistence/near-duplicates.ts",
    "packages/server/src/domain/embeddings/persistence/queries.ts",
    "packages/server/src/domain/hub/probe.gen.ts",
  ]) {
    for (const source of [
      'export const q = "SELECT vector_distance_cos(a, b)";',
      "export const q = `SELECT vector_distance_cos(a, b)`;",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: The fixture asserts literal template-source bytes, not interpolation in this test.
      "export const q = (b: string) => sql`SELECT vector_distance_cos(embedding, ${b})`;",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: The fixture asserts literal template-source bytes, not interpolation in this test.
      "export const q = (a: string, b: string) => sql`SELECT ${a} ORDER BY vector_distance_cos(embedding, ${b}) LIMIT 1`;",
      'export const q = (db: Record<string, (a: unknown, b: unknown) => unknown>) => db["vector_distance_cos"](1, 2);',
    ]) {
      rows.push([path, source, { [VECTOR_COSINE]: 1 }]);
    }
    rows.push([path, "// vector_distance_cos is search's — cited in a comment\nexport const x = 1;", {}]);
  }
  for (const path of ["packages/server/src/domain/search/persistence/nearest.ts", "packages/client/src/features/probe.ts"]) {
    rows.push([path, 'export const q = "SELECT vector_distance_cos(a, b)";', {}]);
  }
  const { actual, expected } = await verdicts(rows, [VECTOR_COSINE]);
  expect(actual).toEqual(expected);
});

// The canon writers and the two files that write rows the cap already judged: the import check and the fork copy.
const CANON_WRITERS = [
  "packages/server/src/domain/chat/persistence/canon-write.ts",
  "packages/server/src/domain/chat/persistence/import-write.ts",
  "packages/server/src/domain/chat/verbs/fork.ts",
] as const;

// Each write shape a security review probed against the rule, with the findings it must raise outside the writers.
const CANON_WRITE_SHAPES: readonly (readonly [source: string, findings: number])[] = [
  // Builder writes.
  ["export const w = (tx: D, text: string) => tx.update(messageVariants).set({ content: text });", 1],
  [
    "export const w = (db: D, text: string) => db.insert(messageVariants).values(row).onConflictDoUpdate({ target: messageVariants.id, set: { content: text } });",
    1,
  ],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: The fixture asserts literal template-source bytes, not interpolation in this test.
  ["export const w = (db: D, text: string) => db.update(messageVariants).set({ content: sql`upper(${text})` });", 1],
  ["export const w = (db: D, text: string) => db.update((messageVariants)).set({ content: text });", 1],
  ["export const w = (db: D, text: string) => db.update(tables.messageVariants).set({ content: text });", 1],
  // Raw SQL, by the table's name or by an interpolation of the table.
  // biome-ignore lint/suspicious/noTemplateCurlyInString: The fixture asserts literal template-source bytes, not interpolation in this test.
  ["export const w = (db: D, text: string, id: string) => db.run(sql`update message_variants set content = ${text} where id = ${id}`);", 1],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: The fixture asserts literal template-source bytes, not interpolation in this test.
  ["export const w = (db: D, text: string) => db.all(sql`UPDATE message_variants SET reasoning = ${text} RETURNING id`);", 1],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: The fixture asserts literal template-source bytes, not interpolation in this test.
  ["export const w = (db: D, text: string, id: string) => db.run(sql`insert into message_variants (id, content) values (${id}, ${text})`);", 1],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: The fixture asserts literal template-source bytes, not interpolation in this test.
  ["export const w = (db: D, text: string) => db.run(sql`update ${messageVariants} set content = ${text}`);", 1],
  ['export const w = (db: D) => db.run("UPDATE message_variants SET content = ?");', 1],
  // A `.set` argument whose keys a spread or a branch carries.
  ["export const w = (db: D, content: string) => db.update(messageVariants).set({ ...{ content } });", 1],
  ["export const w = (db: D, patch: P) => db.update(messageVariants).set({ ...patch, tokensIn: 1 });", 1],
  ["export const w = (db: D, b: boolean, text: string) => db.update(messageVariants).set(b ? { content: text } : { reasoning: text });", 1],
  // A builder stored before its `.set`, and the table handed to a helper the rule cannot follow.
  ['const u = (db: D) => db.update(messageVariants);\nexport const w = (db: D) => u(db).set({ content: "x" });', 1],
  ["export const w = (text: string) => updateOf(messageVariants).set({ content: text });", 1],
  // Rebinding the table under another name.
  ["const [t] = [messageVariants];\nexport const w = t;", 1],
  ['export const w = (db: D) => db.update((0, messageVariants)).set({ content: "x" });', 1],
  ["let t: unknown;\nt = messageVariants;", 1],
  ['export const w = (db: D, t = messageVariants) => db.update(t).set({ content: "x" });', 1],
  ['export const w = (db: D, b: boolean) => db.update(b ? messageVariants : messages).set({ content: "x" });', 1],
  ['export const w = (db: D) => db.update({ v: messageVariants }.v).set({ content: "x" });', 1],
  ['export { messageVariants as x } from "@orb/db";', 1],
  ['import { messageVariants } from "@orb/db";\nexport { messageVariants as x };', 1],
  ['export { messageVariants } from "@orb/db";', 1],
  // Raw SQL that names the table schema-qualified, as an identifier, or through its runtime name.
  // biome-ignore lint/suspicious/noTemplateCurlyInString: The fixture asserts literal template-source bytes, not interpolation in this test.
  ["export const w = (db: D, text: string) => db.run(sql`update main.message_variants set content = ${text}`);", 1],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: The fixture asserts literal template-source bytes, not interpolation in this test.
  ['export const w = (db: D, text: string) => db.run(sql`UPDATE "main"."message_variants" SET content = ${text}`);', 1],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: The fixture asserts literal template-source bytes, not interpolation in this test.
  ['export const w = (db: D, text: string) => db.run(sql`update ${sql.identifier("message_variants")} set content = ${text}`);', 1],
  ['export const w = (db: D) => db.run(sql.raw("update " + getTableName(messageVariants) + " set content = \'x\'"));', 1],
  // A `.set` argument behind a type wrapper.
  ["export const w = (db: D, text: string) => db.update(messageVariants).set({ content: text } satisfies Patch);", 1],
  ['export const w = (db: D) => db.update(messageVariants).set({ content: "x" } as const);', 1],
  ["export const w = (db: D, patch: P) => db.update(messageVariants).set({ ...patch } satisfies Patch);", 1],
  ["export const w = (db: D, b: boolean, text: string) => db.update(messageVariants).set((b ? { content: text } : {}) as Patch);", 1],
  // A helper spelled like a query-builder read method, off a receiver that is not a select chain.
  ['export const w = (h: H) => h.from(messageVariants).set({ content: "x" });', 1],
  ['export const w = (h: H) => h.innerJoin(messageVariants).set({ content: "x" });', 1],
  // The table held in, read off, or destructured out of a holder. A namespace import is refused as well, so each
  // namespace row finds the import and the read.
  ["export const tables = { messages, messageVariants };", 1],
  ['import * as schema from "@orb/db";\nexport const t = schema.messageVariants;', 2],
  ['import * as schema from "@orb/db";\nconst { messageVariants: t } = schema;\nexport const w = (db: D) => db.update(t).set({ content: "x" });', 2],
  ['import * as schema from "@orb/db";\nexport const { messageVariants } = schema;', 2],
  // The db module taken whole: a computed key or a helper handed the namespace reaches the table under no name.
  ['import * as schema from "@orb/db";\nexport const pick = (key: keyof typeof schema) => schema[key];', 1],
  ['import * as schema from "@orb/db";\nexport const w = (db: D) => writeEvery(db, schema);', 1],
  ['export * from "@orb/db";', 1],
  ['export const load = () => import("@orb/db");', 1],
  // A helper spelled `delete` that is not drizzle's: it takes a second argument, or a `.set` or `.values` follows it.
  ["export const w = (h: H, text: string) => h.delete(messageVariants, { content: text });", 1],
  ['export const w = (h: H) => h.delete(messageVariants).set({ content: "x" });', 1],
  ["export const w = (h: H, row: R) => h.delete(messageVariants).values(row);", 1],
  // The keys of a `.set(variable)` are not in the source; the rule does not judge it.
  ["export const w = (db: D, values: V) => db.update(messageVariants).set(values).where(w);", 0],
];

test("only the canon writers insert a message variant or write its text, whatever the receiver or binding spelling", CONFIG_TIMEOUT, async () => {
  const rows: Row[] = [];
  for (const path of [
    "packages/server/src/domain/chat/verbs/x.ts",
    "packages/server/src/domain/chat/persistence/x.ts",
    "packages/server/src/domain/chat/engine/x.ts",
    "packages/server/src/entry/compose/x.ts",
  ]) {
    for (const source of [
      "export const w = (db: D) => db.update(messageVariants).set({ content }).where(w);",
      ...MESSAGE_TEXT_CAPPED_COLUMNS.map((column) => `export const w = (db: D, text: string) => db.update(messageVariants).set({ ${column}: text });`),
      'export const w = (db: D, text: string) => db.update(messageVariants).set({ "content": text });',
      "export const w = (db: D, key: string, text: string) => db.update(messageVariants).set({ [key]: text });",
      "export const w = (tx: D, text: string) => tx.update(schema.messageVariants).set({ reasoning: text });",
      "export const w = (db: D, text: string) => db.update(messageVariants as never).set({ content: text });",
      "export const w = (db: D) => db.insert(messageVariants).values(row);",
      "export const w = (ctx: C) => ctx.db?.insert(messageVariants);",
      'export const w = (db: D) => db["insert"](messageVariants);',
      "export const w = (db: D) => db.insert(schema.messageVariants);",
      "export const w = (db: D) => insertRowsAsJson(db, messageVariants, rows);",
      'const KEY = "update";\nexport const w = (db: D) => db[KEY](messageVariants);',
      'import { messageVariants as variants } from "@orb/db";\nexport const w = (db: D) => db.update(variants).set({ content: "x" });',
      "export const table = messageVariants;",
    ]) {
      rows.push([path, source, { [CANON_TEXT]: 1 }]);
    }
    for (const [source, findings] of CANON_WRITE_SHAPES) {
      rows.push([path, source, { [CANON_TEXT]: findings }]);
    }
    // The read positions: a query source, a join, a select map, the read helpers, a `sql` interpolation, drizzle's
    // one-argument delete and a type query.
    for (const source of [
      "export const w = (db: D) => db.update(messageVariants).set({ tokensIn: 1, costUsd: null }).where(w);",
      "export const w = (db: D) => db.update(messageVariants).set({ toolCalls: sql`json_set(tool_calls, path, name)` });",
      "export const r = (db: D, text: string) => db.select().from(messageVariants).where(eq(messageVariants.content, text));",
      "export const r = (db: D) => db.select().from(messages).innerJoin(messageVariants, eq(messageVariants.id, messages.selectedVariantId));",
      "export const r = (db: D) => db.select({ row: messageVariants, tuple: rowTuple(messageVariants) }).from(messageVariants);",
      'export const selected = aliasedTable(messageVariants, "selected_variant");',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: The fixture asserts literal template-source bytes, not interpolation in this test.
      "export const n = sql<number>`(select count(*) from ${messageVariants} where ${messageVariants.messageId} = ${messages.id})`;",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: The fixture asserts literal template-source bytes, not interpolation in this test.
      "export const d = sql`DELETE FROM ${messageVariants} WHERE ${messageVariants.id} IN (${ids})`;",
      "export const w = (db: D) => db.delete(messageVariants).where(w);",
      'export const other = alias(messageVariants, "mv_other");',
      "export const n = (db: D, where: W) => db.$count(messageVariants, where);",
      "export const r = (db: D) => db.selectDistinct().from(tables.messageVariants).leftJoin(messages, w);",
      "export const r = (db: D) => db.query.messageVariants.findMany();",
      "export const w = (db: D) => db.update(messageVariants).set({ tokensIn: 1 } satisfies Patch);",
      'import { messageVariants } from "@orb/db";\nexport type Variant = typeof messageVariants.$inferSelect;',
      "export const w = (db: D, text: string) => db.update(messages).set({ content: text });",
      "export const w = (db: D) => db.insert(messages).values(row);",
    ]) {
      rows.push([path, source, {}]);
    }
  }
  for (const path of [
    ...CANON_WRITERS,
    "packages/server/src/foundation/observability/debug/inspect/x.ts",
    "packages/client/src/features/probe.ts",
    "tests/server/domain/chat/probe.int.test.ts",
  ]) {
    for (const source of [
      "export const w = (db: D) => db.insert(messageVariants).values(row);",
      "export const w = (db: D, text: string) => db.update(messageVariants).set({ content: text });",
      "export const counted = [messages, messageVariants];",
    ]) {
      rows.push([path, source, {}]);
    }
  }
  const { actual, expected } = await verdicts(rows, [CANON_TEXT]);
  expect(actual).toEqual(expected);
});
