// The Params readout's capability half with its CONNECTION SWITCHER (inference program §5.3a): the effective
// profile and the capability card describe one role or connection, named as role · provider · model. The pick is
// view state only; the panel still writes nothing (the readout's read-only pin).
//
// The Select stays outside the boundary; the profile and the card read under it against a DEFERRED pick, so a
// switch keeps the settled profile on screen until the new one lands. A resolve that throws — the typed no-chat-model
// refusal included — renders through the boundary's error render as the profile's failure band.

import type { CapabilityTarget } from "@orb/contracts/inference";
import { windowForPreset } from "@orb/contracts/inference";
import type { PresetId } from "@orb/kit/ids";
import { Section } from "@orb/ui/layout";
import { Select } from "@orb/ui/select";
import { Text } from "@orb/ui/text";
import { useQuery } from "@tanstack/react-query";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { ReactElement, ReactNode } from "react";
import { useDeferredValue } from "react";
import { QueryBoundary } from "#components";
import type { Trpc } from "#data";
import { useSuspenseQuery, useTRPC } from "#data";
import { CONNECTION_ROLE_LABELS } from "#lib";
import { CHAT_ROLE_TARGET, effectiveTarget, SWITCHER_ROLES, targetFromValue, targetValue } from "#src/features/preset/lib/capability-target.ts";
import { chatReadOf } from "#src/features/preset/lib/chat-capability.ts";
import { mirostatSkipped } from "#src/features/preset/lib/effective-knobs.ts";
import { PRESET_CAPABILITY_CONNECTION_NAME } from "#src/features/preset/lib/preset-names.ts";
import { setPresetReadoutTarget, usePresetReadoutTarget } from "#state";
import { CapabilityCard, EffectiveProfile, EffectiveProfileFailure, EffectiveProfilePending } from "./readout-parts.tsx";

type ConnectionRow = inferOutput<Trpc["connection"]["list"]>[number];
type EffectiveRead = inferOutput<Trpc["preset"]["resolveEffective"]>;

export interface CapabilityPanelProps {
  readonly presetId: PresetId;
  /** Rendered under the card with the same effective read (the open preset's quality mapping). */
  readonly footer?: ((effective: EffectiveRead) => ReactNode) | undefined;
}

export function CapabilityPanel({ presetId, footer }: CapabilityPanelProps): ReactElement {
  const trpc = useTRPC();
  const picked = usePresetReadoutTarget() ?? CHAT_ROLE_TARGET;
  // The Select's items and the in-view line are values with a default: an unread list offers the roles alone.
  const connections = useQuery(trpc.connection.list.queryOptions());
  // Only a row that can chat has sampling and effort for this panel to describe.
  const chatRows = connections.data?.filter((row) => row.tasks.includes("chat"));
  const chatRowIds = chatRows?.map((row) => row.id);
  const { target, removed } = effectiveTarget(picked, chatRowIds);
  const described = effectiveTarget(useDeferredValue(picked), chatRowIds).target;
  const inView = useQuery(trpc.connection.resolveChatCapability.queryOptions({ target })).data;

  return (
    <>
      <Section kicker="Connection in view">
        <Select
          aria-label={PRESET_CAPABILITY_CONNECTION_NAME}
          items={[
            {
              label: "Roles",
              items: SWITCHER_ROLES.map((task) => ({ label: `${CONNECTION_ROLE_LABELS[task]} role`, value: targetValue({ kind: "role", task }) })),
            },
            {
              label: "Connections",
              items: (chatRows ?? []).map((row) => ({ label: row.label, value: targetValue({ kind: "connection", connectionId: row.id }) })),
            },
          ]}
          onValueChange={(value): void => {
            const next = value === null ? null : targetFromValue(value, chatRowIds ?? []);
            if (next !== null) {
              setPresetReadoutTarget(next);
            }
          }}
          value={targetValue(target)}
        />
        {removed ? (
          <Text tone="warning" data-slot="capability-target-removed" voice="gloss">
            The connection you were looking at was removed, so this shows your Chat role.
          </Text>
        ) : null}
        <InViewLine model={inView?.model} row={connections.data?.find((row) => row.id === inView?.connectionId)} target={target} />
      </Section>
      <QueryBoundary
        resetKeys={[presetId, targetValue(described)]}
        fallback={<EffectiveProfilePending />}
        renderError={(error, retry): ReactElement => <EffectiveProfileFailure error={error} onRetry={retry} />}
      >
        <DescribedProfile footer={footer} presetId={presetId} target={described} />
      </QueryBoundary>
    </>
  );
}

/** The profile and the capability card for one target: the resolve, the funnel against it, and the preset's own window. */
function DescribedProfile({
  presetId,
  target,
  footer,
}: {
  readonly presetId: PresetId;
  readonly target: CapabilityTarget;
  readonly footer: CapabilityPanelProps["footer"];
}): ReactElement {
  const trpc = useTRPC();
  const { data: capability } = useSuspenseQuery(trpc.connection.resolveChatCapability.queryOptions({ target }));
  const { data: effective } = useSuspenseQuery(trpc.preset.resolveEffective.queryOptions({ id: presetId, target }));
  const { data: preset } = useSuspenseQuery(trpc.preset.get.queryOptions({ id: presetId }));
  const read = chatReadOf(capability);
  const generation = read?.generation;
  // The window a send runs: on a route whose window the request sets, every role sends its preset's Max context.
  const turnGeneration = read === undefined ? undefined : windowForPreset(read, preset.config.params.maxContextTokens).generation;
  return (
    <>
      <EffectiveProfile
        contextSetByPreset={turnGeneration !== generation}
        contextWindow={turnGeneration?.context.window}
        effective={effective}
        skipped={mirostatSkipped(effective, generation?.sampling.mirostatSkips)}
        subject={subjectOf(target)}
      />
      <CapabilityCard axes={effective.carriage.axes} model={effective.model} read={read} />
      {footer?.(effective)}
    </>
  );
}

/** The profile's signature subject: `chat role`, `utility model role`, or the row the Select names. */
function subjectOf(target: CapabilityTarget): string {
  return target.kind === "role" ? `${CONNECTION_ROLE_LABELS[target.task].toLowerCase()} role` : "the connection picked above";
}

/** `Chat role · OpenRouter · anthropic/claude-sonnet-5` — what a role resolves to. A picked connection is already
 *  named by the Select (an auto-named row's label IS provider · model), so its line is provider · model alone. */
function InViewLine({
  target,
  row,
  model,
}: {
  readonly target: CapabilityTarget;
  readonly row: ConnectionRow | undefined;
  readonly model: string | undefined;
}): ReactElement | null {
  if (row === undefined || model === undefined) {
    return null;
  }
  const resolvedTo = `${row.providerLabel} · ${model}`;
  const line = target.kind === "role" ? `${CONNECTION_ROLE_LABELS[target.task]} role · ${resolvedTo}` : resolvedTo;
  return (
    <Text data-slot="capability-in-view" voice="datum">
      {line}
    </Text>
  );
}
