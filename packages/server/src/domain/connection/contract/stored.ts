// Read JSON bytes only after owner admission; a corrupt row never produces a stand-in a write can persist.

import type { UserConnection } from "@orb/contracts/inference";
import { userConnectionSchema } from "@orb/contracts/inference";
import type { userConnections } from "@orb/db";
import { DomainOperationError } from "@orb/kit/errors";
import { STORED_CONFIG_UNREADABLE } from "#primitives/stored-config";

const CONNECTION_JSON_FIELDS = ["declared", "extras", "transport", "promptCache"] as const satisfies readonly (keyof UserConnection)[];
type ConnectionJsonField = (typeof CONNECTION_JSON_FIELDS)[number];
type ConnectionRow = typeof userConnections.$inferSelect;
export type StoredConnectionRow = Pick<ConnectionRow, Exclude<keyof ConnectionRow, ConnectionJsonField>> & Record<ConnectionJsonField, string | null>;

function columnJson(text: string | null): unknown {
  return text === null ? null : JSON.parse(text);
}

/** Parse the stored row without rewriting bytes. A shape an earlier build stored is rewritten by its migration, so the
 *  read lifts nothing: a row the parse refuses is unreadable, never a stand-in. */
export function parseStoredConnection(row: StoredConnectionRow): UserConnection {
  try {
    return userConnectionSchema.parse({
      ...row,
      declared: columnJson(row.declared),
      extras: columnJson(row.extras),
      transport: columnJson(row.transport),
      promptCache: columnJson(row.promptCache),
    });
  } catch {
    // biome-ignore lint/style/useErrorCause: Raw parser errors may contain stored credential material; this public refusal intentionally excludes their cause.
    throw new DomainOperationError(STORED_CONFIG_UNREADABLE, "The stored connection could not be read. The existing row is untouched.");
  }
}
