// The buddy's corner of the Den: its sprite in the pose the build state calls for, its state, and the session's context
// fill. The mood and bond bars join here when the buddy's mood lands (piece 14); nothing is drawn for them before then.

import type { BuddyBranchId } from "@orb/kit/ids";
import { Card } from "@orb/ui/card";
import { Stack } from "@orb/ui/layout";
import { Meter } from "@orb/ui/meter";
import { Sprite } from "@orb/ui/sprite";
import type { ReactElement } from "react";
import { StatusChip } from "#components";
import { useSuspenseQuery, useTRPC } from "#data";
import { BUDDY_AVATAR_LABEL, DEN_CONTEXT_LABEL, denContextReadout } from "../lib/buddy-copy.ts";
import type { BuildState } from "../lib/den-model.ts";
import { BUILD_STATE_POSE, BUILD_STATE_VOCABULARY } from "../lib/den-model.ts";
import { DEN_PET_PACK } from "../lib/den-pet.ts";

export function DenPerch({ sessionId, state }: { readonly sessionId: BuddyBranchId; readonly state: BuildState }): ReactElement {
  const trpc = useTRPC();
  const { data: context } = useSuspenseQuery(trpc.buddy.context.queryOptions({ sessionId }));
  return (
    <Card variant="surface" data-slot="den-perch">
      <Stack gap="block" align="center">
        <Sprite pack={DEN_PET_PACK} pose={BUILD_STATE_POSE[state]} label={BUDDY_AVATAR_LABEL} size="lg" />
        <StatusChip vocabulary={BUILD_STATE_VOCABULARY} status={state} />
        <Meter
          kind="linear"
          label={DEN_CONTEXT_LABEL}
          max={context.size}
          showValue={true}
          value={context.fill ?? 0}
          formatValue={(): string => denContextReadout(context.fill, context.size)}
        />
      </Stack>
    </Card>
  );
}
