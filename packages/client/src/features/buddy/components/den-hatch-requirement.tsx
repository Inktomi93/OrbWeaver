// A requirement the hatch waits on: the reason as the lead warning line, what to do about it, and the one button that does
// it. The tool-call model and the image model are both requirements, so both are told this way; `id` names the reason so
// the control it blocks can describe itself by it.

import { Button } from "@orb/ui/button";
import { Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";

export interface HatchRequirementProps {
  readonly reason: string;
  readonly next: string;
  readonly id: string;
  readonly action: { readonly label: string; readonly onOpen: () => void };
}

export function HatchRequirement({ reason, next, id, action }: HatchRequirementProps): ReactElement {
  return (
    <Stack gap="tight" align="start" data-slot="den-hatch-gate">
      <Text voice="lead" tone="warning" id={id}>
        {reason}
      </Text>
      <Text voice="quiet">{next}</Text>
      <Button type="button" variant="outline" size="sm" onClick={action.onOpen}>
        {action.label}
      </Button>
    </Stack>
  );
}
