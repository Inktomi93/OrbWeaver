// The reads the composition root binds into one domain from another, rebuilt from the same production
// factories over the root's own database, so a domain suite drives its factory against the op production wires.

import { databaseHandle } from "@orb/db/wiring-driver";
import { createLoadConsentingHostUserId } from "@orb/server/domain/chat";
import { createResolvePersonasForParticipants } from "@orb/server/domain/persona";
import { createResolveUserEnabled } from "@orb/server/domain/sessions";
import type { ServerTestHarness } from "./server.ts";

export function consentingHostOf(root: Pick<ServerTestHarness, "db" | "app">): ReturnType<typeof createLoadConsentingHostUserId> {
  return createLoadConsentingHostUserId({ db: databaseHandle(root.db), resolveUserEnabled: createResolveUserEnabled(root.app.sessions) });
}

export function personasForParticipantsOf(root: Pick<ServerTestHarness, "db">): ReturnType<typeof createResolvePersonasForParticipants> {
  return createResolvePersonasForParticipants({ db: databaseHandle(root.db) });
}
