// The source sets lint blocks mount on, one copy for `eslint.config.ts` and for the codemods that move the shapes those
// blocks refuse, so a codemod visits exactly the files its rule lints.
//
// No imports: a codemod workflow loads this file in the transform sandbox, which has no Node built-ins.

/** Every package's source. */
export const PACKAGE_SOURCE = "packages/*/src/**/*.{ts,tsx}";

/** Every package's and the tooling's own source. */
export const SOURCE = [PACKAGE_SOURCE, "tooling/src/**/*.{ts,tsx}"];

/** The client's source. */
export const CLIENT_SRC = "packages/client/src/**/*.{ts,tsx}";

/** The React source: the client and the UI package. */
export const REACT_SOURCE = [CLIENT_SRC, "packages/ui/src/**/*.{ts,tsx}"];

/** The client's JSX: rules that inspect JSX syntax, not `React.createElement` calls. */
export const CLIENT_JSX_SOURCE = ["packages/client/src/**/*.tsx"];

/** Root configs and scripts that run under Node outside a package's source. */
export const NODE_TOOL_SOURCE = ["*.{ts,mts,cts}", "packages/*/*.{ts,mts,cts}", "scripts/**/*.{ts,mts,cts}"];

/**
 * The Drizzle schema homes, one per database: the main schema directory (`packages/db/drizzle.config.ts`) and the buddy
 * schema file (`packages/db/drizzle.buddy.config.ts`, D363). A home ending in `/` is a directory.
 */
export const DB_SCHEMA_HOMES = ["packages/db/src/schema/", "packages/db/src/buddy/schema.ts"] as const;

/** Every Drizzle schema file, as globs. */
export const DB_SCHEMA_SOURCES = DB_SCHEMA_HOMES.map((home) => (home.endsWith("/") ? `${home}**/*.ts` : home));

/** Whether a repository-relative path is a Drizzle schema file. */
export const isDbSchemaFile = (path: string): boolean => DB_SCHEMA_HOMES.some((home) => (home.endsWith("/") ? path.startsWith(home) : path === home));

/** Each server domain's contract. */
export const DOMAIN_CONTRACT_SOURCES = ["packages/server/src/domain/*/contract/**/*.{ts,tsx}"];

/** The server's source root, as a path prefix. */
export const SERVER_SOURCE_ROOT = "packages/server/src/";
