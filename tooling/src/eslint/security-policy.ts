import { MESSAGE_TEXT_CAPPED_COLUMNS } from "@orb/contracts/chat";
// biome-ignore lint/performance/noNamespaceImport: the vector set is every table the schema module exports with a vector column, so the module is walked whole; tooling is never bundled.
import * as schema from "@orb/db/schema";
import { getTableColumns, getTableName, isTable } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import { getTableConfig } from "drizzle-orm/sqlite-core";
import { SERVER_SOURCE_ROOT } from "../floor/shared-facts/source-globs.ts";
import { SCRUBBER_FACTORY } from "./ambient.ts";
import type { OwnedTableRow } from "./owned-table.ts";
import { alternation, FIREHOSE_SYMBOL, memberNamed } from "./syntax.ts";

const POST_ROW_IDENTITY_NAMES = alternation([
  "Principal",
  "Can",
  "UserRole",
  "USER_ROLES",
  "ParticipantRole",
  "PARTICIPANT_ROLES",
  "ChatMembership",
  "ChatResource",
  "GlobalResource",
  "ResourceRef",
]);

// The modules that export those names: the room-role type and tuple are homed in kit's message-author module.
const POST_ROW_IDENTITY_DOORS = String.raw`/^@orb\/(contracts\/identity|kit\/message-author)$/`;

export const INFRA_AUTH_RESTRICTIONS = [
  {
    id: "infra-auth-no-userid",
    selectors: [
      {
        selector: ":matches(Identifier, JSXIdentifier)[name='userId']",
        message: "D40: infra/auth verifies pre-row identity; resolve userId through sessions at entry/auth/seam.ts.",
      },
    ],
  },
  {
    id: "infra-auth-pre-row-imports",
    selectors: [
      {
        selector: `:matches(ImportDeclaration, ExportNamedDeclaration)[source.value=${POST_ROW_IDENTITY_DOORS}] > :matches(ImportSpecifier[imported.name=${POST_ROW_IDENTITY_NAMES}], ImportSpecifier[imported.value=${POST_ROW_IDENTITY_NAMES}], ExportSpecifier[local.name=${POST_ROW_IDENTITY_NAMES}], ExportSpecifier[local.value=${POST_ROW_IDENTITY_NAMES}], ImportNamespaceSpecifier)`,
        message: "D1/D40: post-row identity and authorization belong above infra/auth; import only pre-row verification contracts here.",
      },
      {
        selector: `ExportAllDeclaration[source.value=${POST_ROW_IDENTITY_DOORS}]`,
        message: "D1/D40: infra/auth cannot reexport post-row identity or authorization through a namespace or star door.",
      },
    ],
  },
];

const DB_MODULE_SOURCE = String.raw`/^@orb\/db(\/|$)|\/db\/src(\/|$)/`;

// A table binding taken from the db package or its schema; a local binding of the same name (a settings object) is not
// a table. A home that passed the binding on under its own module is held by the `-reexport` rows.
const tableImportDoor = (names: string): string =>
  `ImportDeclaration[source.value=${DB_MODULE_SOURCE}] > ImportSpecifier:matches([imported.name=${names}], [imported.value=${names}])`;

const tableExportDoor = (names: string): string => `ExportSpecifier:matches([local.name=${names}], [local.value=${names}])`;

const tableReexportDoor = (names: string): string => `ExportNamedDeclaration[source.value=${DB_MODULE_SOURCE}] > ${tableExportDoor(names)}`;

const DB_STAR_EXPORT = `ExportAllDeclaration[source.value=${DB_MODULE_SOURCE}]`;

const DB_WHOLE_MODULE_DOORS = `:matches(ImportDeclaration[source.value=${DB_MODULE_SOURCE}] > ImportNamespaceSpecifier, ExportAllDeclaration[source.value=${DB_MODULE_SOURCE}], ImportExpression[source.value=${DB_MODULE_SOURCE}])`;

const SCHEMA_TABLES = Object.entries<unknown>(schema).filter((entry): entry is [string, SQLiteTable] => isTable(entry[1]));

function bindingOf(table: SQLiteTable): string {
  const found = SCHEMA_TABLES.find(([, held]) => held === table);
  if (found === undefined) {
    throw new Error(`${getTableName(table)} is not a table @orb/db/schema exports`);
  }
  return found[0];
}

const STATS_ROLLUP_TABLES = [schema.ownerStats, schema.characterStats, schema.dailyStats, schema.modelStats].map(bindingOf);

// The libSQL vector type every `vector32` column declares (`F32_BLOB(<dimensions>)`).
const VECTOR_SQL_TYPE = "F32_BLOB";

const holdsVector = (table: SQLiteTable): boolean => Object.values(getTableColumns(table)).some((column) => column.getSQLType().startsWith(VECTOR_SQL_TYPE));

// The digest's speaker join holds no vector, but its rows are the digest's (Knowledge-Cluster invariant 1). Its foreign
// key into a vector table is checked, so the join cannot stay in the set after it stops belonging to one.
function vectorSatellite(table: SQLiteTable): string {
  if (!getTableConfig(table).foreignKeys.some((key) => holdsVector(key.reference().foreignTable))) {
    throw new Error(`${getTableName(table)} no longer references a vector table; drop it from the vector set`);
  }
  return bindingOf(table);
}

/** The vector tables by their `@orb/db` binding: every schema table with a vector column, and the digest's speaker join.
 *  The set every vector row below holds. */
export const VECTOR_TABLES: readonly string[] = [
  ...SCHEMA_TABLES.filter(([, table]) => holdsVector(table)).map(([name]) => name),
  vectorSatellite(schema.chatDigestSpeakers),
];

const VECTOR_TABLE_NAMES = alternation(VECTOR_TABLES);

const VECTOR_WRITE_METHODS = alternation(["insert", "update", "delete"]);

const STATS_MESSAGE =
  "The stats rollup tables (ownerStats, characterStats, dailyStats, modelStats) are stats' alone; discovery computes no usage rollup (Knowledge-Cluster.md, invariant 5). Consume the injected stats economics op instead.";

const USERS_MESSAGE =
  "The users table is read and written only by domain/sessions and domain/admin (Spine-Identity-and-Auth §1, invariant 10); the debug probe (foundation/observability/debug/inspect) counts its rows by the Tier-2-Foundation.md ruling and holds only ReadOnlyDb, so a write from it fails the typecheck (tests/server/foundation/observability/debug/inspect/read-only-probes.test-d.ts). Take userId from the resolved Principal instead.";

const INBOX_MESSAGE =
  "The notifications inbox table is named only by domain/notifications/persistence and the debug probe (foundation/observability/debug/inspect, Tier-2-Foundation.md). `notifications.record` is the one recipient writer (Core-0 §8); the probe holds only ReadOnlyDb, so a write from it fails the typecheck (tests/server/foundation/observability/debug/inspect/read-only-probes.test-d.ts) and it is no second writer. Route a notification through the injected notifications.record op.";

const SETTINGS_KV_MESSAGE =
  "The settings key-value table is named only by domain/settings/persistence: settings has one writer (Core-0 §8). Read or write a tenant value through the settings KV port, or an app value through the settings service.";

const VECTOR_MESSAGE =
  "A vector table is named only by its import roles: embeddings (owner), search/persistence (retrieval), chat/memory/persistence (bookkeeping), discovery/persistence (analytics) (D20) and the debug probe (foundation/observability/debug/inspect, Tier-2-Foundation.md; it holds only ReadOnlyDb, so a write from it fails the typecheck, tests/server/foundation/observability/debug/inspect/read-only-probes.test-d.ts). Go through the search engine with a producer scope.";

// The import, export and whole-module doors of a row that owns `tables`; `ownedTableRule` adds the doors that need no import.
const ownedTableRow = (id: string, tables: readonly string[], message: string): OwnedTableRow => {
  const names = alternation(tables);
  return {
    id,
    tables,
    message,
    selectors: [tableImportDoor(names), tableReexportDoor(names), DB_WHOLE_MODULE_DOORS].map((selector) => ({ selector, message })),
  };
};

/** The rows whose subject is a set of owned tables, each built by `ownedTableRule`. */
export const OWNED_TABLE_RESTRICTIONS: readonly OwnedTableRow[] = [
  ownedTableRow("discovery-no-stats-rollups", STATS_ROLLUP_TABLES, STATS_MESSAGE),
  ownedTableRow("no-direct-users-read", ["users"], USERS_MESSAGE),
  ownedTableRow("notifications-inbox-owner", ["notifications"], INBOX_MESSAGE),
  ownedTableRow("settings-kv-owner", ["settings"], SETTINGS_KV_MESSAGE),
  ownedTableRow("vector-scope-derived", VECTOR_TABLES, VECTOR_MESSAGE),
];

// A `-reexport` row holds every server file, homes included, so no home passes a table binding on under its own module.
const reexportRow = (id: string, tables: readonly string[], message: string): Pick<OwnedTableRow, "id" | "selectors"> => ({
  id,
  selectors: [tableExportDoor(alternation(tables)), DB_STAR_EXPORT].map((selector) => ({ selector, message })),
});

export const TABLE_IMPORT_RESTRICTIONS = [
  reexportRow("no-direct-users-read-reexport", ["users"], USERS_MESSAGE),
  reexportRow("notifications-inbox-owner-reexport", ["notifications"], INBOX_MESSAGE),
  reexportRow("settings-kv-owner-reexport", ["settings"], SETTINGS_KV_MESSAGE),
  reexportRow("vector-scope-derived-reexport", VECTOR_TABLES, VECTOR_MESSAGE),
  {
    id: "vector-scope-derived-write",
    selectors: [
      `CallExpression:matches([callee.property.name=${VECTOR_WRITE_METHODS}], [callee.property.value=${VECTOR_WRITE_METHODS}], [callee.computed=true]:not([callee.property.type='Literal'])):matches([arguments.0.name=${VECTOR_TABLE_NAMES}], [arguments.0.property.name=${VECTOR_TABLE_NAMES}], [arguments.0.property.value=${VECTOR_TABLE_NAMES}], [arguments.0.expression.name=${VECTOR_TABLE_NAMES}])`,
      // Rebinding keeps the canonical name at every write position, which is what the write selector reads.
      `ImportSpecifier:matches([imported.name=${VECTOR_TABLE_NAMES}], [imported.value=${VECTOR_TABLE_NAMES}]):not([local.name=${VECTOR_TABLE_NAMES}])`,
      `VariableDeclarator:matches([init.name=${VECTOR_TABLE_NAMES}], [init.expression.name=${VECTOR_TABLE_NAMES}])`,
      `AssignmentExpression:matches([right.name=${VECTOR_TABLE_NAMES}], [right.expression.name=${VECTOR_TABLE_NAMES}])`,
      // An import home's own namespace door would hide the table name from the write position.
      DB_WHOLE_MODULE_DOORS,
    ].map((selector) => ({
      selector,
      message:
        "Only domain/embeddings/persistence inserts, updates or deletes a vector table, under its canonical name (D20). Route the write through embeddings.store.",
    })),
  },
  {
    id: "vector-scope-derived-cosine",
    selectors: [":matches(Literal[value=type(string)][value=/vector_distance_cos/], TemplateElement[value.raw=/vector_distance_cos/])"].map((selector) => ({
      selector,
      message:
        "vector_distance_cos is spelled only in domain/search/persistence; discovery uses in-memory cosine and memory delegates to the injected searchDigests op (D20).",
    })),
  },
];

const CLAIM_WRITER = "claimExternalIdIfUnbound";

const PENDING_JOIN_WRITER = "insertPendingSignupUserStatement";

const SUBJECT_WRITER_NAMES = alternation([CLAIM_WRITER, PENDING_JOIN_WRITER]);

const SUBJECT_KEYS = alternation(["externalId", "external_id"]);

const IDENTITY_WRITER_MESSAGE =
  "Invariant 10: bind users.externalId only through the registered sessions capabilities (provisionIdentity, linkExternalId, the D259 pending-join confirm) and their writers in sessions/persistence/users.ts.";

const PLAIN_SPELLING_MESSAGE =
  "Spell the users table and its write chain plainly: an import alias, a type wrapper or a computed verb hides the write from the identity-writer rules.";

const memberAt = (path: string, name: string): string => memberNamed(name, path === "" ? "" : `${path}.`);

const memberSpelledAt = (path: string, value: string): string =>
  `:matches([${path}.computed=false][${path}.property.name=${value}], [${path}.computed=true][${path}.property.type='Literal'][${path}.property.value=${value}], [${path}.computed=true][${path}.property.type='TemplateLiteral'][${path}.property.expressions.length=0][${path}.property.quasis.0.value.cooked=${value}])`;

const keySpelled = (value: string): string =>
  `:matches([computed=false][key.type='Identifier'][key.name=${value}], [key.type='Literal'][key.value=${value}], [computed=true][key.type='TemplateLiteral'][key.expressions.length=0][key.quasis.0.value.cooked=${value}])`;

const stringSpelled = (value: string): string =>
  `:matches(Literal[value=${value}]:not(TSLiteralType > Literal), TemplateLiteral[expressions.length=0]:not(TSLiteralType > TemplateLiteral) > TemplateElement[value.cooked=${value}])`;

const TYPE_WRAPPER = ":matches(TSAsExpression, TSSatisfiesExpression, TSNonNullExpression, TSTypeAssertion)";

const DATA_WRAPPER = ":matches(TSAsExpression, TSSatisfiesExpression, TSTypeAssertion)";

const usersTableAt = (path: string): string =>
  `:matches([${path}.type='Identifier'][${path}.name='users'], [${path}.type='MemberExpression']${memberAt(path, "users")})`;

const USERS_TABLE_CALL = `CallExpression:matches(${memberAt("callee", "insert")}, ${memberAt("callee", "update")})${usersTableAt("arguments.0")}`;

const USERS_INSERT_VALUES = `CallExpression${memberAt("callee", "values")}[callee.object.type='CallExpression']${memberAt("callee.object.callee", "insert")}${usersTableAt("callee.object.arguments.0")}`;

const USERS_UPDATE_SET = `CallExpression${memberAt("callee", "set")}[callee.object.type='CallExpression']${memberAt("callee.object.callee", "update")}${usersTableAt("callee.object.arguments.0")}`;

const USERS_ROW_WRITE = `:matches(${USERS_INSERT_VALUES}, ${USERS_UPDATE_SET})`;

const USERS_UPSERT = `CallExpression${memberAt("callee", "onConflictDoUpdate")}[callee.object.type='CallExpression']${memberAt("callee.object.callee", "values")}[callee.object.callee.object.type='CallExpression']${memberAt("callee.object.callee.object.callee", "insert")}${usersTableAt("callee.object.callee.object.arguments.0")}`;

const UPSERT_SET_KEY = `Property${keySpelled("'set'")}`;

const USERS_POSITIONAL_INSERT = `CallExpression${memberAt("callee", "select")}[callee.object.type='CallExpression']${memberAt("callee.object.callee", "insert")}${usersTableAt("callee.object.arguments.0")}[arguments.length>0]`;

const PERSISTENCE_VERB = (name: string): string => `CallExpression:matches([callee.name='${name}'], ${memberAt("callee", name)})`;

const USERS_DATA_CALL = `:matches(${USERS_ROW_WRITE}, ${USERS_UPSERT}, ${PERSISTENCE_VERB("insertUser")}, ${PERSISTENCE_VERB("updateUser")})`;

const DYNAMIC_KEY = "Property[computed=true]:not([key.type='Literal'], [key.type='TemplateLiteral'][key.expressions.length=0])";

const DYNAMIC_KEY_WRITE = `${USERS_DATA_CALL} ObjectExpression > ${DYNAMIC_KEY}`;

const DYNAMIC_CALLEE =
  "[callee.type='MemberExpression'][callee.computed=true]:not([callee.property.type='Literal'], [callee.property.type='TemplateLiteral'][callee.property.expressions.length=0])";

const USERS_WRITE_CALL = `CallExpression:matches([callee.name=/^(insertUser|updateUser)$/], ${["insertUser", "updateUser", "set", "values", "onConflictDoUpdate"].map((name) => memberAt("callee", name)).join(", ")})`;

const nonNullish = (path: string): string =>
  `:not([${path}.type='Literal'][${path}.raw='null']):not([${path}.type='Identifier'][${path}.name='undefined']):not([${path}.type=/^TS(As|Satisfies)Expression$/][${path}.expression.raw='null'])`;

const SUBJECT_KEYED_WRITE = `${USERS_WRITE_CALL} ObjectExpression > Property${keySpelled(SUBJECT_KEYS)}${nonNullish("value")}`;

const SUBJECT_ASSIGNMENT = `AssignmentExpression:matches([operator='='], [operator='??='], [operator='||='], [operator='&&='])[left.type='MemberExpression']${memberSpelledAt("left", SUBJECT_KEYS)}${nonNullish("right")}`;

const INSIDE_SUBJECT_WRITER = `:matches(FunctionDeclaration[id.name=${SUBJECT_WRITER_NAMES}], VariableDeclarator[id.name=${SUBJECT_WRITER_NAMES}]) *`;

const SUBJECT_STRING_MESSAGE = `${IDENTITY_WRITER_MESSAGE} A string spelling of the subject column hides the bind from these rules.`;

const writerReference = (name: string): { selector: string; message: string }[] => [
  { selector: `Identifier[name='${name}']`, message: IDENTITY_WRITER_MESSAGE },
  { selector: stringSpelled(`'${name}'`), message: IDENTITY_WRITER_MESSAGE },
];

// A raw SQL write: the verb, an optional schema qualifier, then the table name or, in a template, an interpolation of
// the table.
const RAW_WRITE_VERB = String.raw`(?:insert(?:\s+or\s+\w+)?\s+into|replace\s+into|update(?:\s+or\s+\w+)?)`;

const SQL_QUOTE = "[`\"']?";

const RAW_WRITE_SCHEMA = String.raw`(?:${SQL_QUOTE}\w+${SQL_QUOTE}\.)?`;

const rawWriteText = (table: string): string => String.raw`/\b${RAW_WRITE_VERB}\s+${RAW_WRITE_SCHEMA}${SQL_QUOTE}${table}${SQL_QUOTE}(?!\w)/i`;

const RAW_WRITE_HEAD = String.raw`/\b${RAW_WRITE_VERB}\s+${RAW_WRITE_SCHEMA}${SQL_QUOTE}$/i`;

const RAW_USERS_WRITE_TEXT = rawWriteText("users");

const VARIANTS = "messageVariants";

const variantsTableAt = (path: string): string =>
  `:matches([${path}.type='Identifier'][${path}.name='${VARIANTS}'], [${path}.type='MemberExpression']${memberAt(path, VARIANTS)})`;

const VARIANTS_INSERT = `CallExpression${memberAt("callee", "insert")}${variantsTableAt("arguments.0")}`;

const VARIANTS_JSON_INSERT = `CallExpression:matches([callee.name='insertRowsAsJson'], ${memberAt("callee", "insertRowsAsJson")})${variantsTableAt("arguments.1")}`;

const VARIANTS_UPDATE = `CallExpression${memberAt("callee", "update")}${variantsTableAt("arguments.0")}`;

const VARIANTS_UPDATE_SET = `CallExpression${memberAt("callee", "set")}[callee.object.type='CallExpression']${memberAt("callee.object.callee", "update")}${variantsTableAt("callee.object.arguments.0")}`;

// A query-builder source or join counts as a read only on a select chain, so a helper spelled `from` is not one.
const SELECT_CHAIN_METHOD = "/^(select|selectDistinct|selectDistinctOn|from|innerJoin|leftJoin|rightJoin|fullJoin|crossJoin)$/";

// drizzle's delete takes the table alone and its builder has no `.set` or `.values`, so a `delete` call that takes
// more, or that a write method follows, is a helper spelled like it.
const DRIZZLE_DELETE = `CallExpression[arguments.length=1]${memberAt("callee", "delete")}:not(:matches(MemberExpression${memberNamed("set")}, MemberExpression${memberNamed("values")}) > CallExpression.object)`;

// The value positions that only read the table: the object of a member read, a select-chain source or join, drizzle's
// delete, the drizzle read helpers (`alias` and `aliasedTable` write nothing: drizzle emits the alias name), `$count`, a
// `.select` column map and a `sql` interpolation (a raw write is judged by its text). A write call's own argument is
// judged by the write selectors.
const variantsReadPositions = (ref: string): string =>
  [
    `MemberExpression > ${ref}.object`,
    `CallExpression[callee.property.name=/^(from|innerJoin|leftJoin|rightJoin|fullJoin|crossJoin)$/][callee.object.type='CallExpression'][callee.object.callee.property.name=${SELECT_CHAIN_METHOD}] > ${ref}`,
    `${DRIZZLE_DELETE} > ${ref}`,
    `CallExpression${memberAt("callee", "$count")} > ${ref}`,
    `CallExpression[callee.name=/^(rowTuple|alias|aliasedTable|getTableColumns)$/] > ${ref}`,
    `CallExpression${memberAt("callee", "select")} > ObjectExpression > Property > ${ref}.value`,
    `TemplateLiteral > ${ref}`,
    `:matches(${VARIANTS_INSERT}, ${VARIANTS_JSON_INSERT}, ${VARIANTS_UPDATE}) > ${ref}`,
    `CallExpression${DYNAMIC_CALLEE} > ${ref}`,
  ].join(", ");

// An identifier that is not the table value: a member name (the member is judged), an import or export name (the
// specifier is judged), a type query, or an object key. A destructured key is judged by its own selector.
const VARIANTS_NAME_POSITIONS = [
  "MemberExpression > Identifier.property",
  "ImportSpecifier > Identifier",
  "ExportSpecifier > Identifier",
  "TSTypeQuery > Identifier",
  "TSQualifiedName > Identifier",
  "ObjectExpression > Property > Identifier.key",
].join(", ");

// The `.set` argument, looked through up to two type wrappers (`satisfies`, `as const`).
const variantsSetArgument = (tail: string): string =>
  `:matches(${VARIANTS_UPDATE_SET} > ${tail}, ${VARIANTS_UPDATE_SET} > ${TYPE_WRAPPER} > ${tail}, ${VARIANTS_UPDATE_SET} > ${TYPE_WRAPPER} > ${TYPE_WRAPPER} > ${tail})`;

const CANON_TEXT_WRITE_MESSAGE =
  "Write message_variants rows, or their text columns, through the canon writers in domain/chat/persistence/canon-write.ts; they cap every text column at MESSAGE_TEXT_MAX_CHARS. Only import-write.ts, which checks each imported row, and verbs/fork.ts, which copies stored rows, write the table outside it.";

// Every insert is refused, and an update must call `.set` on the builder at once with an object literal that names no
// capped column, spreads nothing and computes no key. A non-text update (token, cost or tool-call backfills, generation
// observation) stays legal. `.set(variable)` is not judged: its keys are not in the source. Any other value use of the
// table is refused, so a rebinding, a holder or a helper call cannot carry it to a write this rule does not see. The SQL
// name `message_variants` is refused as a bare string, so `sql.identifier` and `sql.raw` cannot spell the table. The db
// module taken whole (a namespace import, `export *`, a dynamic import) is refused, so no computed key (`schema[k]`) or
// helper handed the namespace reaches the table under no name. A `delete` counts as a read only in drizzle's own shape.
// Residual: a raw table name assembled from string pieces (`"message_" + "variants"`). Its text exists only at run
// time, and the schema carries no length CHECK on these columns (the posture in `packages/db/src/schema/index.ts`), so
// review owns it.
export const CANON_TEXT_WRITE_RESTRICTIONS = [
  {
    id: "canon-text-write",
    selectors: [
      VARIANTS_INSERT,
      VARIANTS_JSON_INSERT,
      `${VARIANTS_UPDATE}:not(MemberExpression${memberNamed("set")} > CallExpression.object)`,
      variantsSetArgument(`ObjectExpression > Property${keySpelled(alternation(MESSAGE_TEXT_CAPPED_COLUMNS))}`),
      variantsSetArgument(`ObjectExpression > :matches(${DYNAMIC_KEY}, SpreadElement)`),
      variantsSetArgument(":matches(ConditionalExpression, LogicalExpression)"),
      `CallExpression${DYNAMIC_CALLEE}${variantsTableAt("arguments.0")}`,
      `:matches(Literal[value=${rawWriteText("message_variants")}], TemplateElement[value.raw=${rawWriteText("message_variants")}])`,
      stringSpelled("'message_variants'"),
      `TemplateLiteral:has(TemplateElement[value.raw=${RAW_WRITE_HEAD}]):has(Identifier[name='${VARIANTS}'])`,
      `ImportSpecifier:matches([imported.name='${VARIANTS}'], [imported.value='${VARIANTS}']):not([local.name='${VARIANTS}'])`,
      `ExportSpecifier:matches([local.name='${VARIANTS}'], [local.value='${VARIANTS}'])`,
      `ObjectPattern > Property${keySpelled(`'${VARIANTS}'`)}`,
      `Identifier[name='${VARIANTS}']:not(${VARIANTS_NAME_POSITIONS}, ObjectPattern > Property > Identifier, ${variantsReadPositions("Identifier")})`,
      `MemberExpression${memberAt("", VARIANTS)}:not(${variantsReadPositions("MemberExpression")})`,
      DB_WHOLE_MODULE_DOORS,
    ].map((selector) => ({ selector, message: CANON_TEXT_WRITE_MESSAGE })),
  },
];

const HANDLE_WITHOUT_KEY = `ObjectExpression:has(> Property${keySpelled("'handle'")}):not(:has(> Property${keySpelled("'handleKey'")}))`;

export const IDENTITY_WRITER_RESTRICTIONS = [
  {
    id: "external-id-claim-writer-callers",
    selectors: writerReference(CLAIM_WRITER),
  },
  {
    id: "external-id-pending-join-writer-callers",
    selectors: writerReference(PENDING_JOIN_WRITER),
  },
  {
    id: "external-id-writer-home",
    selectors: [
      {
        selector: `Identifier[name=${SUBJECT_WRITER_NAMES}]:not(FunctionDeclaration > Identifier.id, VariableDeclarator > Identifier.id), ${stringSpelled(SUBJECT_WRITER_NAMES)}`,
        message: `${IDENTITY_WRITER_MESSAGE} A wrapper here would expose a registered writer under a name no caller registry names.`,
      },
      { selector: `${SUBJECT_KEYED_WRITE}:not(${INSIDE_SUBJECT_WRITER})`, message: `${IDENTITY_WRITER_MESSAGE} Only a registered writer may bind here.` },
      { selector: `${SUBJECT_ASSIGNMENT}:not(${INSIDE_SUBJECT_WRITER})`, message: `${IDENTITY_WRITER_MESSAGE} Only a registered writer may bind here.` },
      { selector: stringSpelled(SUBJECT_KEYS), message: SUBJECT_STRING_MESSAGE },
      { selector: `${DYNAMIC_KEY_WRITE}:not(${INSIDE_SUBJECT_WRITER})`, message: `${IDENTITY_WRITER_MESSAGE} Write users keys as plain names.` },
      {
        selector: `${USERS_POSITIONAL_INSERT}:has(Identifier[name=${SUBJECT_KEYS}]):not(${INSIDE_SUBJECT_WRITER})`,
        message: `${IDENTITY_WRITER_MESSAGE} A positional insert that reads a subject is a registered writer.`,
      },
    ],
  },
  {
    id: "external-id-subject-binds",
    selectors: [
      { selector: SUBJECT_KEYED_WRITE, message: IDENTITY_WRITER_MESSAGE },
      { selector: SUBJECT_ASSIGNMENT, message: IDENTITY_WRITER_MESSAGE },
    ],
  },
  {
    id: "external-id-opaque-users-writes",
    selectors: [
      { selector: stringSpelled(SUBJECT_KEYS), message: SUBJECT_STRING_MESSAGE },
      {
        selector: `${USERS_ROW_WRITE}:matches([arguments.0.type!='ObjectExpression'], :has(> ObjectExpression:has(> SpreadElement)))`,
        message: `${IDENTITY_WRITER_MESSAGE} Write users data as a literal whose keys are visible.`,
      },
      { selector: DYNAMIC_KEY_WRITE, message: `${IDENTITY_WRITER_MESSAGE} Write users keys as plain names.` },
      {
        selector: `${USERS_UPSERT}:matches([arguments.0.type!='ObjectExpression'], :has(> ObjectExpression:not(:has(> ${UPSERT_SET_KEY}))), :has(> ObjectExpression:has(> ${UPSERT_SET_KEY}[value.type!='ObjectExpression'])), :has(> ObjectExpression:has(> ${UPSERT_SET_KEY}:has(> ObjectExpression:has(> SpreadElement)))))`,
        message: `${IDENTITY_WRITER_MESSAGE} Write the upsert set as a literal whose keys are visible.`,
      },
      {
        selector: `:matches(${PERSISTENCE_VERB("insertUser")}[arguments.1.type!='ObjectExpression'], ${PERSISTENCE_VERB("updateUser")}[arguments.2.type!='ObjectExpression'], ${PERSISTENCE_VERB("insertUser")}:has(> ObjectExpression:has(> SpreadElement)), ${PERSISTENCE_VERB("updateUser")}:has(> ObjectExpression:has(> SpreadElement)))`,
        message: `${IDENTITY_WRITER_MESSAGE} Pass the users row or patch as a literal whose keys are visible.`,
      },
    ],
  },
  {
    id: "external-id-raw-users-writes",
    selectors: [
      { selector: USERS_POSITIONAL_INSERT, message: `${IDENTITY_WRITER_MESSAGE} A positional users insert binds external_id by column order.` },
      {
        selector: `:matches(Literal[value=${RAW_USERS_WRITE_TEXT}], TemplateElement[value.raw=${RAW_USERS_WRITE_TEXT}])`,
        message: `${IDENTITY_WRITER_MESSAGE} Raw SQL cannot write users outside its persistence file.`,
      },
      {
        selector: `TemplateLiteral:has(> TemplateElement[value.raw=${RAW_WRITE_HEAD}]):has(> :matches(Identifier[name='users'], MemberExpression${memberAt("", "users")}))`,
        message: `${IDENTITY_WRITER_MESSAGE} Raw SQL cannot write users outside its persistence file.`,
      },
    ],
  },
  {
    id: "users-write-plain-spelling",
    selectors: [
      {
        selector:
          "ImportDeclaration[source.value=/^@orb\\u002Fdb(\\u002F|$)/] > ImportSpecifier:matches([imported.name='users'], [imported.value='users'])[local.name!='users']",
        message: PLAIN_SPELLING_MESSAGE,
      },
      { selector: `${TYPE_WRAPPER}${usersTableAt("expression")}`, message: PLAIN_SPELLING_MESSAGE },
      { selector: `${TYPE_WRAPPER} > :matches(${USERS_TABLE_CALL}, ${USERS_INSERT_VALUES})`, message: PLAIN_SPELLING_MESSAGE },
      { selector: `MemberExpression > ChainExpression > :matches(${USERS_TABLE_CALL}, ${USERS_INSERT_VALUES})`, message: PLAIN_SPELLING_MESSAGE },
      { selector: `CallExpression${DYNAMIC_CALLEE}${usersTableAt("arguments.0")}`, message: PLAIN_SPELLING_MESSAGE },
      {
        selector: `CallExpression${DYNAMIC_CALLEE} > MemberExpression.callee > :matches(${USERS_TABLE_CALL}, ${USERS_INSERT_VALUES}).object`,
        message: PLAIN_SPELLING_MESSAGE,
      },
    ],
  },
  {
    id: "handle-key-writer",
    selectors: [
      {
        selector: [
          `${USERS_ROW_WRITE} > ${HANDLE_WITHOUT_KEY}`,
          `${USERS_ROW_WRITE} > ${DATA_WRAPPER} > ${HANDLE_WITHOUT_KEY}`,
          `${USERS_INSERT_VALUES} > ArrayExpression > ${HANDLE_WITHOUT_KEY}`,
          `${USERS_UPSERT} > ObjectExpression > ${UPSERT_SET_KEY} > ${HANDLE_WITHOUT_KEY}`,
          `${USERS_UPSERT} > ObjectExpression > ${UPSERT_SET_KEY} > ${DATA_WRAPPER} > ${HANDLE_WITHOUT_KEY}`,
          `${USERS_UPSERT} > ${DATA_WRAPPER} > ObjectExpression > ${UPSERT_SET_KEY} > ${HANDLE_WITHOUT_KEY}`,
        ].join(", "),
        message:
          "D257: a users write that sets handle also writes handleKey, or the row keeps a stale key that admits a look-alike of the new handle. Write through the sessions persistence verbs, which derive it with handleKey().",
      },
    ],
  },
];

const ROLE_DATA_EXPORTS = [
  { path: "primitives/role-data/index.ts", names: ["captureUserRole", "captureParticipantRole"] },
  { path: "primitives/role-data/registry.ts", names: ["userRoleCodes", "participantRoleCodes"] },
  { path: "primitives/role-data/decode/index.ts", names: ["isUserRoleState", "isParticipantRoleState", "userRoleValue", "participantRoleValue"] },
  {
    path: "domain/guards/guard.ts",
    names: ["isBootstrapOwnerRole", "isBootstrapOwnerRoleCode", "can", "requireAdmin", "requireOwner", "isAdmin", "isOwner", "canAgent"],
  },
  { path: "domain/chat/substrate/participants-host.ts", names: ["hostSeatOf", "hostUserIdOf", "standingSeatsOf"] },
  {
    path: "domain/chat/substrate/member-visibility.ts",
    names: [
      "viewerHoldsHost",
      "viewerReadsHidden",
      "stripMessagesForViewer",
      "stripMemberCardForViewer",
      "createViewerTextScrub",
      "projectViewReturnForViewer",
      "stripChatEventForMember",
      "scrubDeltaEventForMember",
      "createMemberDeltaStamper",
      "scrubChatEventReplayForMember",
    ],
  },
  { path: "domain/chat/persistence/role-encoding.ts", names: ["prepareContinueRestoreForRoleData"] },
  { path: "entry/http/auth-meta.ts", names: ["registerAuthMeta"] },
  {
    path: "transport/trpc/role-output.ts",
    names: [
      "viewerViewSchema",
      "adminUserViewSchema",
      "participantViewSchema",
      "chatDetailSchema",
      "chatListPageSchema",
      "chatLineageViewSchema",
      "startChatResultSchema",
      "forkResultSchema",
      "redeemInviteResultSchema",
    ],
  },
  {
    path: "domain/databank/persistence/scope.ts",
    names: [
      "requireIngestDestination",
      "attachIngestDestination",
      "insertIngestDocument",
      "resolveChatHiddenDocumentIds",
      "resolveChatDocumentSources",
      "resolveActiveDocumentScope",
      "resolveActiveDocumentIds",
    ],
  },
  { path: "domain/admin/persistence/queries.ts", names: ["userCols", "loadUser", "listUsers", "toAdminUserData"] },
  {
    path: "entry/compose/chat.ts",
    names: [
      "createSignupMinterCheck",
      "activePersonaIdFor",
      "voicePersonaFor",
      "createTurnPersonaResolver",
      "buildChatToolOps",
      "createRunChatTurnBridge",
      "createTaskWindowReaders",
      "createGeneratePictureOp",
      "speakerArbiterFor",
      "buildChatService",
    ],
  },
  { path: "domain/sessions/verbs/validate.ts", names: ["createValidate"] },
  { path: "domain/sessions/verbs/load-user-by-id.ts", names: ["createLoadUserById"] },
  { path: "domain/sessions/verbs/provision-identity.ts", names: ["createProvisionIdentity"] },
  { path: "entry/auth/seam.ts", names: ["readSessionCookie", "createHostPrincipalResolver", "createAuthSeam"] },
  {
    path: "domain/automation/persistence/canon-reads.ts",
    names: [
      "loadCallerRole",
      "isBookAttachedToChat",
      "countChatMessages",
      "loadPresentHumanMemberIds",
      "isDomainRowOwnedBy",
      "isBookOwnedBy",
      "listRuleEntryTitles",
      "listAnalysisWindow",
      "maxVisibleSeq",
      "latestAuditableReply",
      "hasActiveGame",
    ],
  },
  {
    path: "domain/chat/persistence/queries.ts",
    names: [
      "normalizeToolOrdinals",
      "loadChatRow",
      "loadPendingHandoff",
      "selectStandingNominationChatIds",
      "loadMemberChat",
      "listMemberChats",
      "countMemberChats",
      "loadViewerLastTurnAt",
      "loadForkChildren",
      "loadChatMessageStats",
      "loadViewerLastTurns",
      "loadChatLastMessages",
      "loadAncestorChain",
      "loadMaxMessageSeq",
      "loadPendingUserText",
      "loadIsReplyToLatestUserMessage",
      "loadCanonHistory",
      "loadRecordedSystemTokens",
      "loadCanonContentSignatures",
      "loadCanonReasoningParts",
      "loadCanonProviderItems",
      "loadCanonCues",
      "loadMessageView",
      "readRetainedCanonContributions",
      "loadCanonStatRows",
      "loadSwipeStatRows",
      "loadSlotTarget",
      "loadContinueSnapshot",
      "loadMessagesPage",
      "loadChatEventPage",
      "loadChatEventById",
      "loadChatEventBounds",
      "loadMessageVariantSummaries",
      "loadVariantWire",
      "loadVariantMessageId",
      "loadMessageSeqs",
      "loadAuthoredUserMessageIds",
      "retainOpenGreetingWindow",
      "loadHasUserMessage",
      "loadHasSelectedCanonUserMessage",
      "loadCanonHistoryAfter",
      "loadStandaloneVariableDeltasWithRaw",
      "loadMessageVariableDeltas",
      "loadVariableDeltas",
      "toStandaloneFoldRow",
      "loadTurnOrigin",
      "loadVariantDelta",
      "loadStoredVariables",
      "loadRuntimeVariables",
      "loadStoredUserMacroValues",
      "loadChatInjections",
      "loadMessageSlots",
      "loadVariantsByMessageIds",
    ],
  },
  {
    path: "domain/chat/persistence/participants-read.ts",
    names: [
      "loadPresentRole",
      "loadPresentVisibilityRow",
      "loadPresentVisibilityRows",
      "loadPresentJoinedAt",
      "loadPresentHumanUserIds",
      "loadPresentCharacterSeats",
      "isCharacterSeated",
      "loadParticipants",
      "characterSeatedInAnotherChat",
      "characterEverSeatedInChat",
      "buildInitialParticipantRows",
      "loadParticipantsBatch",
      "captureParticipantRow",
    ],
  },
  { path: "domain/chat/verbs/edit.ts", names: ["createEdit"] },
  { path: "domain/chat/verbs/read.ts", names: ["createRead"] },
  { path: "domain/chat/verbs/participants.ts", names: ["createParticipants", "setParticipantActivePersona"] },
];

export const ROLE_DATA_RESTRICTIONS = ROLE_DATA_EXPORTS.map(({ path, names }, index) => ({
  id: `role-data-export-surface-${index}`,
  path,
  selectors: [
    {
      selector:
        ":matches(ExportAllDeclaration[exportKind!='type'], ExportDefaultDeclaration, TSExportAssignment), ExportNamedDeclaration[exportKind!='type'] > ExportSpecifier[exportKind!='type'], ExportNamedDeclaration > :matches(TSImportEqualsDeclaration, TSModuleDeclaration, TSDeclareFunction)",
      message: "Role codec owners expose only their canonical declared API, never an alias, namespace, default or reexport door.",
    },
    {
      selector: `ExportNamedDeclaration > :matches(FunctionDeclaration, ClassDeclaration, TSEnumDeclaration)[id.name!=${alternation(names)}], ExportNamedDeclaration > VariableDeclaration > VariableDeclarator:not([id.type='Identifier'][id.name=${alternation(names)}])`,
      message: "Role data owners cannot add exported codec access outside their canonical API.",
    },
  ],
}));

/**
 * Every server import restriction, with the server sources that may make the import. A home ending in `/` is a
 * directory; any other home is one file.
 * @remarks Flat config replaces a rule's options per block, so `eslint.config.ts` builds every server
 * `no-restricted-imports` block from this table: a home's block lifts its own row and keeps every other.
 */
export const SERVER_IMPORT_HOMES = [
  {
    id: "settings-table",
    homes: [`${SERVER_SOURCE_ROOT}domain/settings/`],
    restriction: {
      regex: "^@orb/db(?:/(?:schema|index))?$",
      importNames: ["settings"],
      message: "The settings domain owns this table; inject its registered prefix-scoped KV port.",
    },
  },
  {
    id: "png-card-chunk",
    homes: [`${SERVER_SOURCE_ROOT}domain/import/`, `${SERVER_SOURCE_ROOT}domain/export/`],
    restriction: {
      regex: "^@orb/kit/png-card-chunk(?:/|$)",
      importNames: ["readCardChunk", "writeCardChunk", "isPng"],
      message: "Use the import or export domain for PNG card-chunk operations.",
    },
  },
  {
    // A canon read accepts only the answer chat's resolver minted, so the mint has that one caller.
    id: "visibility-mint",
    homes: [`${SERVER_SOURCE_ROOT}domain/chat/verbs/resolve-viewer-visibility.ts`],
    restriction: {
      regex: "viewer-visibility-registry(?:\\.ts)?$",
      importNames: ["mintViewerVisibility"],
      message: "Only chat's resolveViewerVisibility mints a ViewerVisibility; take the answer from that op.",
    },
  },
  {
    // A second policy writer would overwrite a frame route's own policy, or put one on a route the app policy owns.
    id: "secure-headers",
    homes: [`${SERVER_SOURCE_ROOT}entry/http/security-headers.ts`],
    restriction: {
      regex: "^hono/secure-headers$",
      message: "The security headers module owns every policy header; register an own-policy route through its registerOwnPolicyRoute.",
    },
  },
] as const;

/**
 * The chat domain, which reads character, persona and asset rows only through the owner ops its contract declares.
 * @remarks Dependency-cruiser cannot tell the named exports of the `@orb/db` door apart (D335), so ESLint's
 * `no-restricted-imports` refuses these tables under this directory. A direct join would skip the owner's scope rule,
 * which the art gate and every seat guard depend on.
 */
export const CHAT_ART_GATE_ROOT = `${SERVER_SOURCE_ROOT}domain/chat/`;

/** The other domains' tables the art gate reads through owner ops, through either door that exports them. */
export const CHAT_ART_GATE_RESTRICTION = {
  regex: "^@orb/db(?:/schema)?$",
  importNames: ["assets", "characters", "personas"],
  message: "chat reads these rows through the owner ops its contract declares",
} as const;

export const TURN_IDENTITY_RESTRICTIONS = [
  {
    id: "turn-identity-name",
    selectors: [
      {
        selector:
          ":matches(Identifier[name='principal']:not(Property[shorthand=true] > Identifier.key):not(ImportSpecifier[imported.name='principal'][local.name='principal'] > Identifier.imported):not(ExportSpecifier[local.name='principal'][exported.name='principal'] > Identifier.exported), JSXIdentifier[name='principal'])",
        message: "D19: the turn engine receives frozen runAsUserId/funderUserId/triggeredBy facts, never a request principal binding.",
      },
    ],
  },
  {
    // Matching the imported name from any source also covers barrels, re-exports and an unresolvable door.
    id: "turn-identity-principal",
    selectors: [
      {
        selector:
          // A heritage clause names a namespace member as a MemberExpression, which TSQualifiedName does not match.
          ":matches(ImportSpecifier[imported.name='Principal'], ImportSpecifier[imported.value='Principal'], ExportSpecifier[local.name='Principal'], ExportSpecifier[local.value='Principal'], TSQualifiedName[right.name='Principal'], TSImportType[qualifier.name='Principal'], :matches(TSInterfaceHeritage, TSClassImplements) > MemberExpression[property.name='Principal'])",
        message: "D19: the chat engine is Principal-blind; resolve the runAsUserId/triggeredBy triple at the verb layer and pass it down.",
      },
      {
        // `Parameters<typeof send>[0]` over a verb, or a verb module's renamed re-export, reaches the Principal unnamed.
        selector: ":matches(ImportDeclaration, ExportNamedDeclaration, ExportAllDeclaration)[source.value=/(^|\\/)verbs(\\/|$)/]",
        message: "D19: the chat engine reads nothing from the verb layer, where the caller's Principal lives; the verb passes the resolved triple down.",
      },
    ],
  },
];

const MEMBER_CARD_VIEW = "MemberCardView";

const MEMBER_CARD_CLAMPS = alternation(["clampMemberCard", "resolveCardVisibility"]);

export const SERVER_SCOPE_RESTRICTIONS = [
  {
    id: "member-card-clamped",
    selectors: [
      {
        selector: `:matches(TSInterfaceDeclaration, TSTypeAliasDeclaration) > Identifier.id[name='${MEMBER_CARD_VIEW}']`,
        message: "D22: MemberCardView has one home, @orb/contracts/chat; a re-spelled projection is how the clamp levels diverged.",
      },
    ],
  },
  {
    id: "member-card-clamped-clamp",
    selectors: [
      {
        selector: `:matches(FunctionDeclaration, TSDeclareFunction) > Identifier.id[name=${MEMBER_CARD_CLAMPS}], VariableDeclarator > Identifier.id[name=${MEMBER_CARD_CLAMPS}]`,
        message: "D22: the member-card clamp lives only in domain/chat/substrate/auth; a second clamp re-spells the visibility levels.",
      },
    ],
  },
  {
    id: "member-card-clamped-verb",
    selectors: [
      {
        selector: ":matches(Identifier, JSXIdentifier)[name='getRosterCardView']",
        message: "D22: read roster cards through chat's getMemberCard so every reader uses the same clamp.",
      },
    ],
  },
  {
    id: "membership-fan-guard",
    selectors: [
      {
        selector: ":matches(Identifier, JSXIdentifier)[name='emitUserEvent']",
        message:
          "D16/D18: chat is membership-scoped; member-visible state rides emitChatChanged or the chat bus, never an actor-only emitUserEvent that can exclude a co-member.",
      },
    ],
  },
];

export const AMBIENT_GLOBAL_RESTRICTIONS = [
  {
    id: "no-raw-egress",
  },
  {
    id: "no-raw-http-client",
  },
  {
    id: "sole-env-reader",
  },
  {
    id: "scrubber-home",
    selectors: [
      {
        selector: `:matches(${[
          `ImportSpecifier[imported.name='${SCRUBBER_FACTORY}']`,
          `ImportSpecifier[imported.value='${SCRUBBER_FACTORY}']`,
          `ExportSpecifier[local.name='${SCRUBBER_FACTORY}']`,
          `ExportSpecifier[local.value='${SCRUBBER_FACTORY}']`,
          `MemberExpression[computed=false][property.name='${SCRUBBER_FACTORY}']`,
          `MemberExpression[computed=true][property.value='${SCRUBBER_FACTORY}']`,
          `MemberExpression[computed=true][property.type='TemplateLiteral'][property.quasis.0.value.cooked='${SCRUBBER_FACTORY}']`,
          `ObjectPattern > Property[key.name='${SCRUBBER_FACTORY}']`,
          `ObjectPattern > Property[key.value='${SCRUBBER_FACTORY}']`,
        ].join(", ")})`,
        message:
          "D118: only the producer stamp (domain/chat/substrate/member-visibility.ts) constructs the hidden-span stream scrubber; read the stamped `memberText`, because a reader's cold scrubber forwards a hidden span's tail.",
      },
    ],
  },
];

const PLUGIN_DUMP_SPELLINGS = [
  "MemberExpression[property.name='dump']",
  "Property[key.name='dump']",
  ":matches(Literal[value='dump'], TemplateElement[value.cooked='dump'])",
];

const PLUGIN_DUMP_MESSAGE =
  "Only the marshal (`marshal.ts`) calls the QuickJS binding's `dump`, on a primitive its walk already bounded: a dump walks a guest tree on the HOST stack, so a deep value overflows it and corrupts the shared WASM runtime, a getter or proxy can answer a depth check and the dump with two different trees, and a dumped promise disposes a handle the host still owns. Read a guest value through the marshal's `fromGuest`, or `tryDumpGuestValue` in the membrane (D46).";

export const PLUGIN_DUMP_SELECTORS = PLUGIN_DUMP_SPELLINGS.map((selector) => ({ selector, message: PLUGIN_DUMP_MESSAGE }));

// The binding's C-string calls, in every member spelling.
const PLUGIN_STRING_CALL = "/^(getString|newString)$/";
const PLUGIN_STRING_CALL_SPELLINGS = [
  `MemberExpression[computed=false][property.name=${PLUGIN_STRING_CALL}]`,
  `MemberExpression[computed=true][property.value=${PLUGIN_STRING_CALL}]`,
  `MemberExpression[computed=true][property.type='TemplateLiteral'][property.quasis.0.value.cooked=${PLUGIN_STRING_CALL}]`,
  `ObjectPattern > Property[key.name=${PLUGIN_STRING_CALL}]`,
];

const PLUGIN_STRING_CALL_MESSAGE =
  "Only the marshal (`marshal.ts`) reads or writes a guest string: the binding's `getString` and `newString` pass C strings, so a NUL ends the string and a guest key `a\\0b` reaches the host as `a`, and `getString` runs a guest object's `toString`. Read through the marshal's `fromGuest` and write through `newHostString`.";

export const PLUGIN_STRING_CALL_SELECTORS = PLUGIN_STRING_CALL_SPELLINGS.map((selector) => ({ selector, message: PLUGIN_STRING_CALL_MESSAGE }));

// A key the guest authors and names itself (an action, a surface, a frame call) is not an entity id.
const GUEST_AUTHORED_KEYS = alternation(["actionId", "surfaceId", "callId"]);
const ID_NAMED = "/Ids?$/";
const BARE_STRING_SHAPES = [
  "TSStringKeyword",
  "TSUnionType > TSStringKeyword",
  "TSArrayType > TSStringKeyword",
  "TSTypeOperator > TSArrayType > TSStringKeyword",
];
// The guest-facing read projections whose own `id` is the entity's id.
const SANDBOX_VIEW = "TSInterfaceDeclaration[id.name=/^Plugin\\w*View$/] > TSInterfaceBody > TSPropertySignature[key.name='id']";
const SANDBOX_WIRE_ID_MESSAGE =
  "An id crossing the plugin sandbox is typed `SandboxWireId<Brand>` from @orb/kit/ids, never a bare `string`: the position records which id it carries without claiming a validation the membrane never performs.";

export const SANDBOX_WIRE_ID_RESTRICTIONS = [
  {
    id: "sandbox-wire-id",
    selectors: BARE_STRING_SHAPES.flatMap((shape) =>
      [
        `TSPropertySignature[key.name=${ID_NAMED}]:not([key.name=${GUEST_AUTHORED_KEYS}]) > TSTypeAnnotation > ${shape}`,
        `Identifier[name=${ID_NAMED}]:not([name=${GUEST_AUTHORED_KEYS}]) > TSTypeAnnotation > ${shape}`,
        `${SANDBOX_VIEW} > TSTypeAnnotation > ${shape}`,
      ].map((selector) => ({ selector, message: SANDBOX_WIRE_ID_MESSAGE })),
    ),
  },
];

export const SERVER_EVENT_RESTRICTIONS = [
  {
    id: "firehose-import-allowlist",
    selectors: [
      {
        selector: `:matches(ImportSpecifier[imported.name='${FIREHOSE_SYMBOL}'], ExportSpecifier[local.name='${FIREHOSE_SYMBOL}'])`,
        message: `The all-chats firehose \`${FIREHOSE_SYMBOL}\` is importable ONLY by the composition root (entry/compose). It is unclamped by type — no chatId, no caller, no per-member history-floor verdict — so any per-user surface fed from it ships a join-history leak (D162). Tail \`subscribeChatEvents\` behind the member-gated \`chatEventBounds\` probe instead.`,
      },
      {
        selector: `:matches(MemberExpression[computed=false][property.name='${FIREHOSE_SYMBOL}'], MemberExpression[computed=true][property.value='${FIREHOSE_SYMBOL}'])`,
        message: `The all-chats firehose \`${FIREHOSE_SYMBOL}\` is importable ONLY by the composition root (entry/compose) (D162).`,
      },
    ],
  },
  {
    id: "bus-channel-primitive",
    selectors: [
      {
        selector:
          ":matches(ImportDeclaration[source.value=/^(node:)?events$/] > ImportSpecifier[imported.name='EventEmitter'], ExportNamedDeclaration[source.value=/^(node:)?events$/] > ExportSpecifier[local.name='EventEmitter'])",
        message:
          "`EventEmitter` under packages/server/src/transport/ outside the mint — `defineBusChannel` (transport/trpc/bus-channel.ts) is the ONE transport EventEmitter home; a bespoke emitter bypasses that shared lifecycle.",
      },
      {
        selector: "NewExpression[callee.type='MemberExpression'][callee.property.name='EventEmitter']",
        message:
          "`new events.EventEmitter()` under packages/server/src/transport/ outside the mint — route the bus through `defineBusChannel` (transport/trpc/bus-channel.ts).",
      },
    ],
  },
];
