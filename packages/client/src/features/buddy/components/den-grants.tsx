// What the user lets their buddy do (D60): one checklist over the closed `AGENT_ACTIONS` tuple, each action in the words the
// user approves it by. `GrantsChecklist` is the control and holds no state, so the hatch form (which chooses before the buddy
// exists) and the Den's Settings (which edits the stored set) draw the same one. `DenGrants` is the stored set: the draft
// starts at what the server holds and Save replaces the whole set, so what the screen shows is what is stored.

import type { AgentAction } from "@orb/contracts/identity";
import { AGENT_ACTIONS } from "@orb/contracts/identity";
import { Button } from "@orb/ui/button";
import { Fieldset, FieldsetLegend } from "@orb/ui/fieldset";
import { Row, Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { useState } from "react";
import { SettingCheckboxRow } from "#components";
import { useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { rethrowUnlessTrpcFailure } from "#lib";
import { useSetBuddyGrants } from "../hooks/use-buddy-mutations.ts";
import { BUDDY_GRANT_WORDS, GRANTS_NAME, GRANTS_NOTE, GRANTS_SAVE, GRANTS_SAVE_NOTE } from "../lib/buddy-copy.ts";

export type GrantSet = ReadonlySet<AgentAction>;

export interface GrantsChecklistProps {
  readonly value: GrantSet;
  readonly onChange: (next: GrantSet) => void;
  readonly disabled?: boolean;
}

export function GrantsChecklist({ value, onChange, disabled = false }: GrantsChecklistProps): ReactElement {
  return (
    <Fieldset data-slot="den-grants">
      <FieldsetLegend>{GRANTS_NAME}</FieldsetLegend>
      <Stack gap="field">
        {AGENT_ACTIONS.map((action) => (
          <SettingCheckboxRow
            key={action}
            label={BUDDY_GRANT_WORDS[action].label}
            description={BUDDY_GRANT_WORDS[action].description}
            checked={value.has(action)}
            disabled={disabled}
            onChange={(checked): void => onChange(checked ? new Set([...value, action]) : new Set([...value].filter((held) => held !== action)))}
          />
        ))}
      </Stack>
    </Fieldset>
  );
}

function sameGrants(a: GrantSet, b: GrantSet): boolean {
  return a.size === b.size && [...a].every((action) => b.has(action));
}

function GrantsForm({ granted }: { readonly granted: readonly AgentAction[] }): ReactElement {
  const trpc = useTRPC();
  const save = useSetBuddyGrants({ trpc, invalidation: useInvalidation() });
  const stored: GrantSet = new Set(granted);
  const [draft, setDraft] = useState<GrantSet>(stored);
  return (
    <Stack gap="field">
      <GrantsChecklist value={draft} onChange={setDraft} disabled={save.isPending} />
      <Row gap="field" align="center" wrap={true}>
        <Button
          size="sm"
          loading={save.isPending}
          disabled={sameGrants(draft, stored)}
          onClick={(): void => {
            // useSetBuddyGrants carries its errorToast.
            save.mutateAsync({ actions: [...draft] }).catch(rethrowUnlessTrpcFailure);
          }}
        >
          {GRANTS_SAVE}
        </Button>
        <Text voice="gloss" ink="muted">
          {GRANTS_SAVE_NOTE}
        </Text>
      </Row>
      <Text voice="gloss" ink="muted" cap="prose">
        {GRANTS_NOTE}
      </Text>
    </Stack>
  );
}

export function DenGrants(): ReactElement {
  const trpc = useTRPC();
  const { data: granted } = useSuspenseQuery(trpc.buddy.grants.queryOptions());
  // The form is keyed by the stored set, so a save (or a change from another tab) starts the draft from what is stored.
  return <GrantsForm key={granted.join()} granted={granted} />;
}
