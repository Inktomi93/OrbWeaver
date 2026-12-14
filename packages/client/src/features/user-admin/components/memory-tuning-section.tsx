// The Memory tuning admin SECTION (Phase B ③) — the write-side memory config: AppSettings.memoryDefaults
// (the recall/consolidation knobs), an admin-tier b-nature override: each field shows its deployment floor and
// whether it's an active override; Reset clears the whole nested override to the floor (the merge-safe
// `{ <key>: null }`). Numeric knobs batch a Save; the mode enum + keywordMatch boolean write immediately.
// Reads getAppSettingsWithOverrides for the honest floor-vs-override story. Summary sampling is not here:
// each user's Utility role picks its preset (D304).
//
// A settings-SECTION CONTRIBUTION (§6c) at the `admin` anchor, owned by user-admin (admin-tier config).

import type { MemoryRetrievalMode } from "@orb/contracts/search";
import { MEMORY_RETRIEVAL_MODES } from "@orb/contracts/search";
import type { MemoryDefaults, MemoryDefaultsBoundKey, ResolvedMemoryDefaults } from "@orb/contracts/settings";
import { DEFAULT_MEMORY_DEFAULTS, MEMORY_DEFAULTS_BOUNDS } from "@orb/contracts/settings";
import { Section, Stack } from "@orb/ui/layout";
import type { SelectItems } from "@orb/ui/select";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { useState } from "react";
import { QueryBoundary, SettingRowGroup, useFirstBootRows } from "#components";
import { QueryErrorState, SkeletonRows, useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { saveStateOf, useReportSaveStatus } from "#forms";
import { rethrowUnlessTrpcFailure } from "#lib";
import { useUpdateAppOverrides } from "../hooks/use-admin-mutations.ts";
import { anyFieldOverridden, draftNumber, isOverridden } from "../lib/app-override-model.ts";
import { MEMORY_TUNING_SUBCATEGORY } from "../lib/memory-tuning-nav.ts";
import { clampMemoryDefault } from "../lib/settings.ts";
import { ADMIN_MEMORY_MIN_MATCH_NAME } from "../lib/user-admin-names.ts";
import { AdminOverrideField, AdminOverrideResetRow, AdminOverrideSelect, AdminOverrideSwitch } from "./admin-override-field.tsx";

// The numeric memoryDefaults knobs — each a MemoryDefaults field with a floor in DEFAULT_MEMORY_DEFAULTS.
const NUMERIC_KNOBS = [
  {
    key: "blockSize",
    label: "Block size",
    hint: "Messages combined into each stored scene. Larger blocks use fewer summaries but make recall less precise.",
    step: 1,
  },
  {
    key: "verbatimWindow",
    label: "Verbatim window",
    hint: "Recent messages kept in full before memory takes over. A larger window preserves detail but delays long-term memory.",
    step: 1,
  },
  {
    key: "queryWindow",
    label: "Query window",
    hint: "Recent messages used to describe the current topic. More context can help, but can also blur what matters now.",
    step: 1,
  },
  {
    key: "fanOut",
    label: "Fan-out",
    hint: "Smaller summaries combined into each older story arc. Higher values cover more history with coarser detail.",
    step: 1,
  },
  {
    key: "maxTier",
    label: "Story-arc levels",
    hint: "How many levels of older story arcs memory can build. More levels reach farther back with less detail; 0 keeps scenes only.",
    step: 1,
  },
  {
    key: "retrieveK",
    label: "Search candidates",
    hint: "Matches kept after vector search. Higher values give Sharper semantic recall more choices but make reranking compare more memories; when reranking succeeds, Reranked memories still caps what reaches the prompt. If reranking is unavailable, or Semantic recall is selected, more candidates can use more prompt space. Embedding and vector-search work stay the same.",
    step: 1,
  },
  {
    key: "rerankTo",
    label: "Reranked memories",
    hint: "Matches kept after Sharper semantic recall re-sorts them. More memories use more prompt space.",
    step: 1,
  },
  {
    key: "minScore",
    label: ADMIN_MEMORY_MIN_MATCH_NAME,
    hint: "How closely a stored scene must match the conversation. A higher minimum reduces noise but can miss useful memories.",
    step: 0.05,
  },
] as const satisfies readonly { key: MemoryDefaultsBoundKey; label: string; hint: string; step: number }[];

const MODE_GUIDANCE: Record<MemoryRetrievalMode, { readonly label: string; readonly description: string }> = {
  off: { label: "Off", description: "Recalls no long-term memory. Fastest and uses no memory-model calls." },
  mixA: {
    label: "Chronological recall",
    description: "Recalls stored scenes in time order. No search-model calls, but it is less selective.",
  },
  mixB: {
    label: "Semantic recall",
    description: "Finds stored scenes related to the current conversation. Costs one embedding search per recall.",
  },
  mixC: {
    label: "Sharper semantic recall",
    description:
      "Re-sorts related scenes with the rerank model for sharper recall. Costs an extra model call; if reranking is unavailable, vector order is used.",
  },
  tiered: {
    label: "Story arcs",
    description: "Recalls older scenes as consolidated story arcs. Covers more history with less scene-level detail.",
  },
};

const MODE_ITEMS: SelectItems<MemoryRetrievalMode> = MEMORY_RETRIEVAL_MODES.map((mode) => ({ value: mode, ...MODE_GUIDANCE[mode] }));

type NumericDraft = Record<MemoryDefaultsBoundKey, string>;

function toNumericDraft(effective: ResolvedMemoryDefaults): NumericDraft {
  return {
    blockSize: String(effective.blockSize),
    verbatimWindow: String(effective.verbatimWindow),
    queryWindow: String(effective.queryWindow),
    fanOut: String(effective.fanOut),
    maxTier: String(effective.maxTier),
    retrieveK: String(effective.retrieveK),
    rerankTo: String(effective.rerankTo),
    minScore: String(effective.minScore),
  };
}

/** The only-moved memoryDefaults numeric delta: each draft value CLAMPED to its schema bounds (so an
 *  out-of-range input never reaches the write path and trips the silent-wipe `.catch`), included only when it
 *  differs from the effective baseline. A non-finite draft clamps to `null` → dropped. */
function diffNumeric(effective: ResolvedMemoryDefaults, draft: NumericDraft): MemoryDefaults {
  const patch: Record<string, number> = {};
  for (const { key } of NUMERIC_KNOBS) {
    const clamped = clampMemoryDefault(key, draftNumber(draft[key]));
    if (clamped !== null && clamped !== effective[key]) {
      patch[key] = clamped;
    }
  }
  return patch;
}

/** The section's own suspense/error boundary so it is self-contained. */
export function MemoryTuningSection({ anchorId, sectionId }: { readonly anchorId: string; readonly sectionId: string }): ReactElement {
  const firstBootRows = useFirstBootRows({ wide: 16, narrow: 22 });
  return (
    // RESERVED — one of the two LONGEST admin knob stacks — the sentence it replaced under-reserved by most of a screen.
    <QueryBoundary
      resetKeys={[]}
      fallback={<SkeletonRows count={5} />}
      renderError={(_error, retry): ReactElement => <QueryErrorState label="memory tuning: administrators only" onRetry={retry} />}
      reserveRows={firstBootRows}
      reserveKey="config.admin.memoryTuning"
    >
      <MemoryTuningBody anchorId={anchorId} sectionId={sectionId} />
    </QueryBoundary>
  );
}

function MemoryTuningBody({ anchorId, sectionId }: { readonly anchorId: string; readonly sectionId: string }): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const { data } = useSuspenseQuery(trpc.settings.getAppSettingsWithOverrides.queryOptions());
  const save = useUpdateAppOverrides({ trpc, invalidation, failureShownInline: "the admin section's save error line" });

  const stored = data.overrides.memoryDefaults ?? null;
  // The effective memoryDefaults baseline = the floor ⊕ stored override (per field), every knob present.
  const effective: ResolvedMemoryDefaults = { ...DEFAULT_MEMORY_DEFAULTS, ...(stored ?? {}) };
  const [draft, setDraft] = useState<NumericDraft>(() => toNumericDraft(effective));

  const patch = diffNumeric(effective, draft);
  const dirty = Object.keys(patch).length > 0;
  const anyDefaultsOverridden = anyFieldOverridden(stored);
  const invalid = NUMERIC_KNOBS.some(({ key }) => clampMemoryDefault(key, draftNumber(draft[key])) === null);
  useReportSaveStatus(sectionId, saveStateOf(save.isPending, save.error !== null, { dirty, invalid }));

  // memoryDefaults writes MERGE over the currently-stored overrides so untouched knobs survive; the enum +
  // boolean write immediately, the numeric knobs via Save. Reset clears the whole nested override.
  const writeMemoryDefaults = (delta: MemoryDefaults): void => {
    save.mutateAsync({ partial: { memoryDefaults: { ...(stored ?? {}), ...delta } } }).catch(rethrowUnlessTrpcFailure);
  };
  const resetMemoryDefaults = (): void => {
    // Re-sync the local draft to the floor so the input VALUE flips to the default alongside the "Using the
    // deployment default" copy — otherwise the input keeps the stale typed value (side-eye P2: a visible
    // contradiction). `useState` runs its initializer once, so the post-reset refetch alone never updates it.
    setDraft(toNumericDraft(DEFAULT_MEMORY_DEFAULTS));
    save.mutateAsync({ partial: { memoryDefaults: null } }).catch(rethrowUnlessTrpcFailure);
  };

  return (
    <Section divider={true} heading={MEMORY_TUNING_SUBCATEGORY.label} id={anchorId}>
      <Stack gap="field">
        <Text voice="label" ink="muted">
          Recall &amp; consolidation. Unchanged controls use the deployment defaults.
        </Text>
        <SettingRowGroup>
          <AdminOverrideSelect
            label="Retrieval mode"
            hint={MODE_GUIDANCE[effective.mode].description}
            value={effective.mode}
            items={MODE_ITEMS}
            overridden={isOverridden(stored?.mode)}
            floorLabel={MODE_GUIDANCE[DEFAULT_MEMORY_DEFAULTS.mode].label}
            onSet={(next): void => writeMemoryDefaults({ mode: next as MemoryRetrievalMode })}
          />
          <AdminOverrideSwitch
            label="Keyword match"
            hint="Also recall scenes whose saved keywords appear in recent messages. This can catch exact names, but may add loosely related scenes."
            value={effective.keywordMatch}
            overridden={isOverridden(stored?.keywordMatch)}
            floorLabel={DEFAULT_MEMORY_DEFAULTS.keywordMatch ? "on" : "off"}
            onSet={(next): void => writeMemoryDefaults({ keywordMatch: next })}
          />
          {NUMERIC_KNOBS.map(({ key, label, hint, step }) => (
            <AdminOverrideField
              key={key}
              label={label}
              hint={hint}
              value={draft[key]}
              onChange={(next): void => setDraft((d) => ({ ...d, [key]: next }))}
              overridden={isOverridden(stored?.[key])}
              floorValue={DEFAULT_MEMORY_DEFAULTS[key]}
              min={MEMORY_DEFAULTS_BOUNDS[key].min}
              {...(MEMORY_DEFAULTS_BOUNDS[key].max === null ? {} : { max: MEMORY_DEFAULTS_BOUNDS[key].max })}
              step={step}
            />
          ))}
        </SettingRowGroup>
        <AdminOverrideResetRow
          sectionLabel={MEMORY_TUNING_SUBCATEGORY.label}
          dirty={dirty}
          anyOverridden={anyDefaultsOverridden}
          saving={save.isPending}
          error={save.error}
          onSave={(): void => writeMemoryDefaults(patch)}
          onReset={resetMemoryDefaults}
        />
      </Stack>
    </Section>
  );
}
