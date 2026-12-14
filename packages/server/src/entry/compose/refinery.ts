// Compose service and workload authority separately; both share live bindings and one prose resolver.

import type { DatabaseHandle } from "@orb/db/wiring";
import type { WordedIntentOp } from "@orb/inference";
import type { IdSource } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import type { Clock } from "@orb/kit/time";
import type { CharacterService } from "#domain/character";
import {
  createCountRefineryScoreTargets,
  createDeleteSnapshot,
  createListRefineryScoreTargets,
  createLoadOwnedCard,
  createStampRefinerySignals,
} from "#domain/character";
import type { RefineryAssemblyContext, RefineryService, RefineryWorkloadDeps, ResolveStructuredBinding } from "#domain/refinery";
import { createPlanSchema, createRefineryService, isScoreSweepReady } from "#domain/refinery";
import type { SettingsService } from "#domain/settings";
import { createResolveUserProse } from "#domain/settings";
import type { Logger } from "#foundation/observability";
import type { LiveBuses } from "#transport/trpc";
import { minter } from "../contract/minter.ts";

/** Graph inputs; the refinery owns draft planning and settings owns the prose projection. */
export interface RefineryComposeDeps {
  readonly logger: Logger;
  readonly emitUserEvent: LiveBuses["user"]["publishUserEvent"];

  readonly idSource: IdSource;
  readonly db: DatabaseHandle;
  readonly now: Clock;
  readonly roleClientsFor: RefineryAssemblyContext["roleClientsFor"];
  readonly resolveStructuredBinding: ResolveStructuredBinding;
  readonly wordedIntent: WordedIntentOp;
  readonly character: Pick<CharacterService, "snapshot" | "update" | "get" | "duplicate">;
  readonly resolveUtilityPresetParams: RefineryAssemblyContext["resolveUtilityPresetParams"];
  readonly loadUserSettings: SettingsService["loadUserSettings"];
}

/** Service authority and the smaller, session-less workload bundle remain separate. */
export interface RefineryCompose {
  readonly refinery: RefineryService;
  readonly refineryWorkloads: RefineryWorkloadDeps;
}

export function buildRefinery(deps: RefineryComposeDeps): RefineryCompose {
  const resolveUserProse = createResolveUserProse((userId) => deps.loadUserSettings(userId));

  const stampRefinerySignals = createStampRefinerySignals({ db: deps.db });
  const refinery = createRefineryService({
    logger: deps.logger,
    db: deps.db,
    now: deps.now,
    newRefinerySessionId: minter(ID_PREFIX.refinerySession, deps.idSource),
    newRefineryRunId: minter(ID_PREFIX.refineryRun, deps.idSource),
    newRefinerySchemaId: minter(ID_PREFIX.refinerySchema, deps.idSource),
    roleClientsFor: deps.roleClientsFor,
    resolveStructuredBinding: deps.resolveStructuredBinding,
    resolveUtilityPresetParams: deps.resolveUtilityPresetParams,
    resolveUserProse,
    planSchema: createPlanSchema({
      resolveStructuredBinding: deps.resolveStructuredBinding,
      resolveUtilityPresetParams: deps.resolveUtilityPresetParams,
      wordedIntent: deps.wordedIntent,
    }),
    emitUserEvent: deps.emitUserEvent,
    loadOwnedCard: createLoadOwnedCard({ db: deps.db }),
    stampRefinerySignals,
    snapshotCharacter: deps.character.snapshot,
    deleteSnapshot: createDeleteSnapshot({ db: deps.db }),
    updateCharacter: deps.character.update,
    duplicateCharacter: deps.character.duplicate,
  });
  return {
    refinery,
    refineryWorkloads: {
      logger: deps.logger,
      roleClientsFor: deps.roleClientsFor,
      resolveStructuredBinding: deps.resolveStructuredBinding,
      resolveUtilityPresetParams: deps.resolveUtilityPresetParams,
      resolveUserProse,
      listRefineryScoreTargets: createListRefineryScoreTargets({ db: deps.db }),
      countRefineryScoreTargets: createCountRefineryScoreTargets({ db: deps.db, isReady: isScoreSweepReady }),
      stampRefinerySignals,
      emitUserEvent: deps.emitUserEvent,
    },
  };
}
