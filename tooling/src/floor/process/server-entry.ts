// The server's process entry, the one file every launcher runs. Node runs its `.ts` source directly: there is no
// server build step. The Node flags every launcher puts before it live in `packages/server/src/entry/node-flags.ts`.
import { join } from "node:path";

/** The entry inside the `@orb/server` package directory. */
export const SERVER_ENTRY_IN_PACKAGE = join("src", "entry", "index.ts");

/** The entry from the repository root. */
export const SERVER_ENTRY_REL = join("packages", "server", SERVER_ENTRY_IN_PACKAGE);

/** The operator's owner-password reset from the repository root: a process entry beside the server's, never a route. */
export const OWNER_PASSWORD_RESET_ENTRY_REL = join("packages", "server", "src", "entry", "reset-owner-password.ts");
