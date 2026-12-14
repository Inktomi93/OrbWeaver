// domain/notifications — COMPOSITION ROOT: wires the verbs (record/refreshStanding/retract/markAllRead/dismiss/list/replaySince) over one
// shared `NotificationsContext` (zero logic of its own — see contract/service.ts for the domain's D16
// durable-inbox contract, the `emit` composition, and the one-directional edge from chat).

import type { DatabaseHandle } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import type { IdSource } from "@orb/kit/ids";
import type { Clock } from "@orb/kit/time";
import type { Logger } from "#foundation/observability";
import type { ResolveDeliveryPrefs, ResolveStandingAsks } from "#src/ports/notifications.needs.ts";
import { createNotificationsContext } from "./context.ts";
import type { NotificationsService } from "./contract/service.ts";
import { createDelivery } from "./verbs/delivery.ts";
import { createList } from "./verbs/list.ts";
import { createRead } from "./verbs/read.ts";
import { createRecord } from "./verbs/record.ts";
import { createReplaySince } from "./verbs/replay-since.ts";
import { createStanding } from "./verbs/standing.ts";

/** What the composition root needs: the db handle, the injected clock (epoch-ms), the id source, the logger and
 *  the standing-ask resolver. D60's agent-recipient guard is design-of-record under its build-state rider, not a dependency here. */
interface NotificationsServiceDeps {
  db: DatabaseHandle;
  now: Clock;
  readonly idSource: IdSource;
  readonly logger: Logger;
  /** The cross-feature read behind `InboxView.actionable` (`@orb/contracts/notifications`). Required: see the field's
   *  note on `NotificationsContext` for why a defaulted no-op would be a silently wrong indicator. */
  resolveStandingAsks: ResolveStandingAsks;
  /** The recipient's delivery choices, from the settings tier. Required for the reason `NotificationsContext` gives. */
  resolveDeliveryPrefs: ResolveDeliveryPrefs;
}

export function createNotificationsService(deps: NotificationsServiceDeps): NotificationsService {
  const ctx = createNotificationsContext({
    db: databaseForOwner(deps.db),
    now: deps.now,
    resolveStandingAsks: deps.resolveStandingAsks,
    resolveDeliveryPrefs: deps.resolveDeliveryPrefs,
    idSource: deps.idSource,
    logger: deps.logger,
  });
  return {
    ...createRecord(ctx),
    ...createRead(ctx),
    ...createList(ctx),
    ...createReplaySince(ctx),
    ...createDelivery(ctx),
    ...createStanding(ctx),
  };
}
