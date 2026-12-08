// The Params view's two actions for the Chat connection's own server: turn on a sampler the server takes that the
// connection does not list yet, and add a parameter of the server's own. Both are facts about the server, so both are
// saved on the connection and named by its label, never stored in the preset (`docs/plans/custom-endpoints/design.md`,
// the connection/preset split). A hosted vendor's samplers and fields are the vendor's, so the actions show only on a
// connection to the user's own server, which is the one kind of row that holds a base URL.
//
// A turned-on sampler is stated in the connection's sampler set, whole, from the set it reads now; a range sampler takes
// the server's lowest and highest value first, because a range knob without a range is not taken. The parameter action
// opens the connection editor's own parameter form, the one place a typed parameter is authored.

import { ADJUSTED_KNOB_NAMES } from "@orb/contracts/chat";
import type { GenerationCapability, SamplerKnob } from "@orb/contracts/inference";
import { isRangeSampler, SAMPLER_KNOBS, samplerRecordOf, withSamplerTaken } from "@orb/contracts/inference";
import type { UserConnectionId } from "@orb/kit/ids";
import { Button } from "@orb/ui/button";
import { Field } from "@orb/ui/field";
import { InlineAction } from "@orb/ui/inline-action";
import { Row, Stack } from "@orb/ui/layout";
import { NumberField } from "@orb/ui/number-field";
import type { SelectItems } from "@orb/ui/select";
import { Select } from "@orb/ui/select";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { useState } from "react";
import { useUpdateConnection } from "#components";
import { useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { CONNECTIONS_LIST_ADDRESS } from "#lib";
import { openConfigTo, requestConnectionEditor } from "#state";
import {
  ADD_SAMPLER_CANCEL_NAME,
  ADD_SAMPLER_FIELD_LABELS,
  ADD_SAMPLER_NAME,
  ADD_SAMPLER_PICK_LABEL,
  ADD_SAMPLER_RANGE_GLOSS,
  ADD_SERVER_PARAM_NAME,
  addSamplerSaveName,
} from "../lib/server-fact-actions-names.ts";

type Generation = Pick<GenerationCapability, "sampling" | "samplerSpellings">;

export function ServerFactActions({
  chatConnectionId,
  generation,
}: {
  readonly chatConnectionId: UserConnectionId | undefined;
  /** The Chat connection's folded generation capability: the samplers it takes now. */
  readonly generation: Generation | undefined;
}): ReactElement | null {
  const trpc = useTRPC();
  const [adding, setAdding] = useState(false);
  // The list the editor surface already reads holds the row, so the actions cost no read of their own.
  const { data: connections } = useSuspenseQuery(trpc.connection.list.queryOptions());
  const connection = connections.find((row) => row.id === chatConnectionId);
  if (connection === undefined || connection.baseUrl === null || generation === undefined) {
    return null;
  }
  const untaken = SAMPLER_KNOBS.filter((knob) => !samplerRecordOf(knob, generation, {}).takes);
  return (
    <Stack data-slot="preset-server-fact-actions" gap="tight">
      <Stack gap="tight" rows="control">
        {untaken.length === 0 || adding ? null : (
          <InlineAction minWidth="shrinks" onClick={(): void => setAdding(true)} step="label" variant="link">
            {ADD_SAMPLER_NAME}
          </InlineAction>
        )}
        <InlineAction
          minWidth="shrinks"
          onClick={(): void => {
            openConfigTo(CONNECTIONS_LIST_ADDRESS.group, CONNECTIONS_LIST_ADDRESS.sub);
            requestConnectionEditor(connection.id, { serverParams: true });
          }}
          step="label"
          variant="link"
        >
          {ADD_SERVER_PARAM_NAME}
        </InlineAction>
      </Stack>
      {adding ? (
        <AddSampler
          connectionId={connection.id}
          connectionLabel={connection.label}
          declared={connection.declared ?? null}
          generation={generation}
          knobs={untaken}
          onDone={(): void => setAdding(false)}
        />
      ) : null}
    </Stack>
  );
}

function AddSampler({
  knobs,
  connectionId,
  connectionLabel,
  declared,
  generation,
  onDone,
}: {
  readonly knobs: readonly SamplerKnob[];
  readonly connectionId: UserConnectionId;
  readonly connectionLabel: string;
  readonly declared: Parameters<typeof withSamplerTaken>[0];
  readonly generation: Generation;
  readonly onDone: () => void;
}): ReactElement {
  const trpc = useTRPC();
  const update = useUpdateConnection({ trpc, invalidation: useInvalidation() });
  const [knob, setKnob] = useState<SamplerKnob | undefined>(knobs[0]);
  const [range, setRange] = useState<{ readonly min: number | undefined; readonly max: number | undefined }>({ min: undefined, max: undefined });
  const items: SelectItems = knobs.map((candidate) => ({ value: candidate, label: ADJUSTED_KNOB_NAMES[candidate].label }));
  const ranged = knob !== undefined && isRangeSampler(knob);
  const { min, max } = range;
  const stated = min === undefined || max === undefined ? undefined : { min, max };
  const ready = knob !== undefined && (!ranged || (stated !== undefined && stated.min <= stated.max));
  const save = (): void => {
    if (knob === undefined) {
      return;
    }
    const patch = { declared: withSamplerTaken(declared, generation.sampling, knob, ranged ? stated : undefined) };
    update.mutate({ connectionId, patch }, { onSuccess: onDone });
  };
  return (
    <Stack gap="tight">
      <Field label={ADD_SAMPLER_PICK_LABEL}>
        <Select
          aria-label={ADD_SAMPLER_PICK_LABEL}
          items={items}
          onValueChange={(next): void => setKnob(knobs.find((candidate) => candidate === next))}
          value={knob ?? ""}
        />
      </Field>
      {ranged ? (
        <>
          <Text voice="gloss">{ADD_SAMPLER_RANGE_GLOSS}</Text>
          <Row gap="field" wrap={true}>
            <Field label={ADD_SAMPLER_FIELD_LABELS.min}>
              <NumberField
                aria-label={ADD_SAMPLER_FIELD_LABELS.min}
                onValueChange={(next): void => setRange({ ...range, min: next ?? undefined })}
                value={min ?? null}
              />
            </Field>
            <Field label={ADD_SAMPLER_FIELD_LABELS.max}>
              <NumberField
                aria-label={ADD_SAMPLER_FIELD_LABELS.max}
                onValueChange={(next): void => setRange({ ...range, max: next ?? undefined })}
                value={max ?? null}
              />
            </Field>
          </Row>
        </>
      ) : null}
      <Row gap="field">
        <Button disabled={update.isPending || !ready} onClick={save} size="sm" type="button">
          {addSamplerSaveName(knob === undefined ? "" : ADJUSTED_KNOB_NAMES[knob].label, connectionLabel)}
        </Button>
        <Button disabled={update.isPending} onClick={onDone} size="sm" type="button" variant="ghost">
          {ADD_SAMPLER_CANCEL_NAME}
        </Button>
      </Row>
    </Stack>
  );
}
