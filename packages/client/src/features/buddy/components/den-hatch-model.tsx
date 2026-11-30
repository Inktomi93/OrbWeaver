// The hatch's model step: the buddy is born bound to a model that makes tool calls (D362), and the role cannot be bound
// before the hatch, so the pick rides the hatch itself. Until the hatch no connection read names the buddy task, so the
// offer is `buddy.hatchModels`, the hatch's own judge over the user's rows; the items are the ones the Model roles slot
// builds (`connectionItems`), so a row that refuses background work is offered disabled with its reason. With none on
// offer, the step says why and opens the add-connection flow.

import { BUDDY_TASK } from "@orb/contracts/inference";
import type { UserConnectionId } from "@orb/kit/ids";
import { Button } from "@orb/ui/button";
import { Row, Stack } from "@orb/ui/layout";
import { Select } from "@orb/ui/select";
import { Heading, Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { useId, useState } from "react";
import { connectionItems } from "#components";
import { useSuspenseQueries, useTRPC } from "#data";
import { ADD_CONNECTION_DOOR } from "#lib";
import { openConfigTo } from "#state";
import { HATCH_ADD_CONNECTION, HATCH_MODEL_LABEL, HATCH_MODEL_NONE, HATCH_MODEL_UNSET } from "../lib/buddy-copy.ts";
import { DenHatch } from "./den-hatch.tsx";

const UNSET_VALUE = "";

/** The hatch with its model pick; Hatch waits until a usable connection is picked. */
export function DenHatchWithModel(): ReactElement {
  const trpc = useTRPC();
  const [{ data: connections }, { data: offered }] = useSuspenseQueries({
    queries: [trpc.connection.list.queryOptions(), trpc.buddy.hatchModels.queryOptions()],
  });
  const compatible = connections.filter((connection) => offered.includes(connection.id));
  const items = connectionItems({ connections, compatible, task: BUDDY_TASK, boundId: null });
  const [picked, setPicked] = useState<UserConnectionId | null>(null);
  const heading = useId();

  const model =
    compatible.length > 0 ? (
      <Stack gap="tight">
        <Heading level={3} voice="kicker" id={heading}>
          {HATCH_MODEL_LABEL}
        </Heading>
        <Select
          aria-labelledby={heading}
          items={[{ label: HATCH_MODEL_UNSET, value: UNSET_VALUE }, ...items]}
          layout="hug"
          value={picked ?? UNSET_VALUE}
          onValueChange={(value): void => {
            setPicked(compatible.find((connection) => connection.id === value)?.id ?? null);
          }}
        />
      </Stack>
    ) : (
      <Row align="center" gap="field" justify="between" wrap={true}>
        <Text voice="quiet" cap="prose">
          {HATCH_MODEL_NONE}
        </Text>
        <Button
          variant="outline"
          size="sm"
          type="button"
          onClick={(): void => openConfigTo(ADD_CONNECTION_DOOR.group, ADD_CONNECTION_DOOR.sub, ADD_CONNECTION_DOOR.setting)}
        >
          {HATCH_ADD_CONNECTION}
        </Button>
      </Row>
    );
  return <DenHatch connectionId={picked} model={model} />;
}
