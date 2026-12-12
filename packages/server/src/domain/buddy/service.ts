// domain/buddy — COMPOSITION ROOT. Wires the verbs over the injected context. ZERO logic.

import { batchHandle, buddyDatabaseForOwner, databaseForOwner } from "@orb/db/wiring-owner";
import type { BuddyAssemblyInput, BuddyContext, BuddyService } from "./contract/service.ts";
import { contextTokensOf } from "./persistence/settings.ts";
import type { LiveRuns } from "./verbs/agent-tools.ts";
import { createRegisterAgentTools } from "./verbs/agent-tools.ts";
import { createApprovalVerbs } from "./verbs/approval.ts";
import { createChatVerbs } from "./verbs/chat.ts";
import { createRegisterConnectionTools } from "./verbs/chat-tools.ts";
import { createCompanionVerbs } from "./verbs/companion.ts";
import { createDeleteVerbs } from "./verbs/delete.ts";
import { createDraftVerbs } from "./verbs/drafts.ts";
import { createRegisterChatTools } from "./verbs/expert-tools.ts";
import { createForkVerbs } from "./verbs/fork.ts";
import { createHatch, createHatchModels, createSetOn, createStatus } from "./verbs/hatch.ts";
import { createHatchRunVerbs } from "./verbs/hatch-run.ts";
import { createHistoryVerbs } from "./verbs/history.ts";
import { createAdmitBuild, createLoopVerbs, createRunBuild } from "./verbs/loop.ts";
import { createMemoryVerbs, createScheduleExtraction, recallFacts } from "./verbs/memory.ts";
import { createPaneReadVerbs } from "./verbs/pane-reads.ts";
import { createPetVerbs } from "./verbs/pet.ts";
import { createRecordHostEvent } from "./verbs/react.ts";
import { createRunWorkbench, runSessionScript } from "./verbs/run-workbench.ts";
import { createSessionVerbs, createStartNamedSession } from "./verbs/sessions.ts";
import { createGrants, createSetGrants } from "./verbs/set-grants.ts";
import { createHatchTraceVerb, createTraceVerb } from "./verbs/trace.ts";
import { createBuddyWorkloadContribution } from "./workload-contributions.ts";

export function createBuddyService(input: BuddyAssemblyInput): BuddyService {
  const db = databaseForOwner(input.db);
  const ctx: BuddyContext = {
    ...input,
    db,
    readContextTokens: (agentUserId) => contextTokensOf(db, agentUserId),
    buddyDb: buddyDatabaseForOwner(input.buddyDb),
    recordLedgerSpend: (batch, _db, spend) => input.recordLedgerSpend(batchHandle(batch), input.db, spend),
  };
  const startNamedSession = createStartNamedSession(ctx);
  const runs: LiveRuns = new Map();
  const drafts = createDraftVerbs(ctx);
  const react = createRecordHostEvent(ctx);
  return {
    hatch: createHatch(ctx),
    hatchModels: createHatchModels(ctx),
    status: createStatus(ctx, runs),
    setOn: createSetOn(ctx),
    ...createCompanionVerbs(ctx, runs, react),
    ...createMemoryVerbs(ctx, react),
    ...createPetVerbs(ctx),
    ...createHatchRunVerbs(ctx),
    setGrants: createSetGrants(ctx),
    grants: createGrants(ctx),
    runWorkbench: createRunWorkbench(ctx),
    ...createDeleteVerbs(ctx),
    ...createSessionVerbs(ctx, startNamedSession, runs),
    ...createHistoryVerbs(ctx, runs),
    ...createForkVerbs(ctx, startNamedSession),
    ...createApprovalVerbs(ctx, react),
    ...drafts,
    ...createLoopVerbs(ctx, runs),
    ...createChatVerbs(ctx, react),
    ...createPaneReadVerbs(ctx),
    trace: createTraceVerb(ctx),
    hatchTrace: createHatchTraceVerb(ctx),
    registerAgentTools: createRegisterAgentTools(ctx, runs, runSessionScript),
    registerChatTools: (register): void => {
      createRegisterChatTools(ctx, drafts.writeDraft)(register);
      createRegisterConnectionTools(ctx, drafts.writeDraft)(register);
    },
    workloadContribution: createBuddyWorkloadContribution({
      runBuild: createRunBuild(
        ctx,
        runs,
        {
          recall: (ownerUserId, size) => recallFacts(ctx, ownerUserId, size),
          scheduleExtraction: createScheduleExtraction(ctx, runs),
        },
        react,
      ),
      admitBuild: createAdmitBuild(ctx),
      emitStream: (workloadId, delta) => ctx.emitWorkloadStream(workloadId, delta),
    }),
  };
}
