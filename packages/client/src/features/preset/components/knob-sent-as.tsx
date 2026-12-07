// A sampler slider's server line: how the Chat connection's server takes the knob. It names the key the value rides
// under and the connection, offers the "whole context" value where the server spells one, and lets the user change the
// key or the server's range in place. That change is a fact about the server, so it is saved on the connection, named
// by the connection's label, and the preset stays as it was (`docs/plans/custom-endpoints/design.md`, the
// connection/preset split).
//
// The line is one cell in the knob grid's rail column, placed like `KnobRow`'s own gloss, so it reads as the row's.

import type { GenerationCapability, SamplerKnob } from "@orb/contracts/inference";
import { samplerKeyOwner, samplerRecordOf, WHOLE_CONTEXT_WINDOW, withSamplerRecord } from "@orb/contracts/inference";
import type { SamplerServerOffer } from "@orb/contracts/preset";
import type { UserConnectionId } from "@orb/kit/ids";
import { Button } from "@orb/ui/button";
import { Field } from "@orb/ui/field";
import { InlineAction } from "@orb/ui/inline-action";
import { Input } from "@orb/ui/input";
import { Row, Stack } from "@orb/ui/layout";
import { NumberField } from "@orb/ui/number-field";
import { Switch } from "@orb/ui/switch";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { useState } from "react";
import { useUpdateConnection } from "#components";
import { useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import type { AppFormInstance } from "#forms/editor";
import { sentAsTakenText } from "#lib";
import type { PresetEditorValues } from "../lib/preset-editor-values.ts";
import type { KnobBinding } from "../lib/sampling-knob-catalog.ts";
import {
  SENT_AS_CANCEL_NAME,
  SENT_AS_FIELD_LABELS,
  sentAsChangeName,
  sentAsEditorTitle,
  sentAsLine,
  sentAsSaveName,
  WHOLE_CONTEXT_LABEL,
  wholeContextName,
} from "../lib/sent-as-names.ts";

export interface KnobSentAsProps {
  readonly form: AppFormInstance<PresetEditorValues>;
  readonly name: KnobBinding["field"];
  readonly knob: SamplerKnob;
  readonly label: string;
  readonly server: SamplerServerOffer;
  readonly connectionId: UserConnectionId;
  /** The Chat connection's folded generation capability: the set an edit states whole, and the knob's spelling it keeps. */
  readonly generation: Pick<GenerationCapability, "sampling" | "samplerSpellings">;
}

export function KnobSentAs({ form, name, knob, label, server, connectionId, generation }: KnobSentAsProps): ReactElement | null {
  const trpc = useTRPC();
  const [editing, setEditing] = useState(false);
  // The list the editor surface already reads holds the row, so the line costs no read of its own.
  const { data: connections } = useSuspenseQuery(trpc.connection.list.queryOptions());
  const connection = connections.find((row) => row.id === connectionId);
  if (connection === undefined) {
    return null;
  }
  return (
    <Stack className="@max-cq-32:col-span-full @cq-32:col-span-2 @cq-32:col-start-2" gap="tight">
      {server.wholeContext === true ? (
        <form.AppField name={name}>
          {(field): ReactElement => (
            <Row align="center" gap="field">
              <Switch
                aria-label={wholeContextName(label)}
                checked={field.state.value === WHOLE_CONTEXT_WINDOW}
                onCheckedChange={(checked): void => field.handleChange(checked ? WHOLE_CONTEXT_WINDOW : undefined)}
              />
              <Text voice="label">{WHOLE_CONTEXT_LABEL}</Text>
            </Row>
          )}
        </form.AppField>
      ) : null}
      <Row align="center" gap="field" wrap={true}>
        <Text voice="gloss">{sentAsLine(server.sentAs, connection.label)}</Text>
        {editing ? null : (
          <InlineAction minWidth="shrinks" onClick={(): void => setEditing(true)} step="label">
            {sentAsChangeName(label)}
          </InlineAction>
        )}
      </Row>
      {editing ? (
        <SentAsEditor
          connectionId={connectionId}
          connectionLabel={connection.label}
          declared={connection.declared}
          generation={generation}
          knob={knob}
          knobLabel={label}
          onDone={(): void => setEditing(false)}
          server={server}
        />
      ) : null}
    </Stack>
  );
}

function SentAsEditor({
  knob,
  knobLabel,
  server,
  connectionId,
  connectionLabel,
  declared,
  generation,
  onDone,
}: {
  readonly knob: SamplerKnob;
  readonly knobLabel: string;
  readonly server: SamplerServerOffer;
  readonly connectionId: UserConnectionId;
  readonly connectionLabel: string;
  readonly declared: Parameters<typeof withSamplerRecord>[0]["declared"];
  readonly generation: KnobSentAsProps["generation"];
  readonly onDone: () => void;
}): ReactElement {
  const trpc = useTRPC();
  const update = useUpdateConnection({ trpc, invalidation: useInvalidation() });
  const record = samplerRecordOf(knob, generation, { samplerKeys: { [knob]: server.sentAs } });
  const [sentAs, setSentAs] = useState(record.sentAs);
  // A bound the user cleared is `undefined` until both are stated again.
  const [range, setRange] = useState<{ readonly min: number | undefined; readonly max: number | undefined }>({
    min: record.range?.min,
    max: record.range?.max,
  });
  const trimmed = sentAs.trim();
  // The write seam refuses a key another owner holds; the editor says so before the save, naming that owner.
  const owner = trimmed === "" ? undefined : samplerKeyOwner(knob, trimmed, declared);
  const save = (): void => {
    const { min, max } = range;
    const next = { ...record, sentAs: trimmed, ...(min === undefined || max === undefined ? {} : { range: { min, max } }) };
    const patch = { declared: withSamplerRecord({ declared, route: server.route, sampling: generation.sampling }, knob, next) };
    update.mutate({ connectionId, patch }, { onSuccess: onDone });
  };
  return (
    <Stack gap="tight">
      <Text voice="label">{sentAsEditorTitle(knobLabel, connectionLabel)}</Text>
      <Field error={owner === undefined ? undefined : sentAsTakenText(trimmed, owner)} label={SENT_AS_FIELD_LABELS.sentAs}>
        <Input aria-label={SENT_AS_FIELD_LABELS.sentAs} autoComplete="off" onChange={(event): void => setSentAs(event.target.value)} value={sentAs} />
      </Field>
      {record.range === undefined ? null : (
        <Row gap="field" wrap={true}>
          <Field label={SENT_AS_FIELD_LABELS.min}>
            <NumberField
              aria-label={SENT_AS_FIELD_LABELS.min}
              onValueChange={(min): void => setRange({ ...range, min: min ?? undefined })}
              value={range.min ?? null}
            />
          </Field>
          <Field label={SENT_AS_FIELD_LABELS.max}>
            <NumberField
              aria-label={SENT_AS_FIELD_LABELS.max}
              onValueChange={(max): void => setRange({ ...range, max: max ?? undefined })}
              value={range.max ?? null}
            />
          </Field>
        </Row>
      )}
      <Row gap="field">
        <Button disabled={update.isPending || trimmed === "" || owner !== undefined} onClick={save} size="sm" type="button">
          {sentAsSaveName(connectionLabel)}
        </Button>
        <Button disabled={update.isPending} onClick={onDone} size="sm" type="button" variant="ghost">
          {SENT_AS_CANCEL_NAME}
        </Button>
      </Row>
    </Stack>
  );
}
