// The System-tuning admin SECTION (Phase B ⑩) — the live scalar admin knobs for prompt transforms,
// model-catalog refresh, image variants, the two upload size caps side by side, and prompt-cache depth. Each shows its deployment
// floor + whether an override is active; Reset clears the section's overrides at once. Reads
// getAppSettingsWithOverrides for the floor-vs-override story and saves only the moved fields through the
// admin-gated updateAppSettings path.
//
// A settings-SECTION CONTRIBUTION (§6c) at the `admin` anchor, owned by user-admin (admin-tier config).

import { PROMPT_CACHE_DEPTH_CEIL } from "@orb/contracts/inference";
import type { AppSettings, EffectiveAppConfig } from "@orb/contracts/settings";
import {
  IMAGE_VARIANT_QUALITY_MAX,
  IMAGE_VARIANT_QUALITY_MIN,
  MAX_IMAGE_BYTES_CEIL,
  MAX_IMAGE_BYTES_FLOOR,
  PROMPT_CACHE_MIN_DEPTH_FLOOR,
} from "@orb/contracts/settings";
import { Section, Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { useState } from "react";
import { QueryBoundary, SettingRowGroup, useFirstBootRows } from "#components";
import { QueryErrorState, SkeletonRows, useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { saveStateOf, useReportSaveStatus } from "#forms";
import { rethrowUnlessTrpcFailure } from "#lib";
import { useUpdateAppOverrides } from "../hooks/use-admin-mutations.ts";
import { draftNumber, envFloor, isOverridden } from "../lib/app-override-model.ts";
import { SYSTEM_TUNING_SUBCATEGORY } from "../lib/system-tuning-nav.ts";
import {
  ADMIN_DATABANK_UPLOAD_CAP_NAME,
  ADMIN_IMAGE_SIZE_CAP_NAME,
  ADMIN_PROMPT_CACHE_DEPTH_NAME,
  ADMIN_PROMPT_TRANSFORM_DEADLINE_NAME,
} from "../lib/user-admin-names.ts";
import { AdminOverrideField, AdminOverrideResetRow } from "./admin-override-field.tsx";

// One editable scalar knob: how to READ its effective baseline off the resolved config, whether a stored
// OVERRIDE is active, and how to build the sparse PATCH (nested paths handled per-field). `min` guards the
// input; the schema's `.catch` is the real fail-safe (an out-of-bounds value drops → the floor governs).
interface KnobDescriptor {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly step: number;
  readonly min: number;
  readonly max?: number;
  readonly read: (r: EffectiveAppConfig) => number;
  readonly overridden: (o: AppSettings) => boolean;
  readonly patch: (value: number) => AppSettings;
}

const KNOBS: readonly KnobDescriptor[] = [
  {
    id: "promptTransformDeadlineMs",
    label: ADMIN_PROMPT_TRANSFORM_DEADLINE_NAME,
    hint: "Per-transform time budget; a transform that outruns it is SKIPPED (the draft passes through unchanged).",
    step: 50,
    min: 1,
    read: (r) => r.promptTransformDeadlineMs,
    overridden: (o) => isOverridden(o.promptTransformDeadlineMs),
    patch: (v) => ({ promptTransformDeadlineMs: v }),
  },
  {
    id: "catalogRefreshIntervalMs",
    label: "Model-catalog refresh cadence (ms)",
    hint: "How often a successful model-catalog snapshot refresh is re-enqueued (a failure retries within the hour).",
    step: 3_600_000,
    min: 1,
    read: (r) => r.catalogRefreshIntervalMs,
    overridden: (o) => isOverridden(o.catalogRefreshIntervalMs),
    patch: (v) => ({ catalogRefreshIntervalMs: v }),
  },
  {
    id: "imageVariantQuality",
    label: "Image-variant quality (1–100)",
    hint: "Lossy-encoder quality for derived image variants. Changing it regenerates variants (folded into the cache key).",
    step: 1,
    min: IMAGE_VARIANT_QUALITY_MIN,
    max: IMAGE_VARIANT_QUALITY_MAX,
    read: (r) => r.imageVariantQuality,
    overridden: (o) => isOverridden(o.imageVariantQuality),
    patch: (v) => ({ imageVariantQuality: v }),
  },
  {
    id: "maxDatabankBytes",
    label: ADMIN_DATABANK_UPLOAD_CAP_NAME,
    hint: "Max single-document upload. May only TIGHTEN below the 20 MiB route belt; an over-belt value is ignored.",
    step: 1_048_576,
    min: 100_000,
    read: (r) => r.maxDatabankBytes,
    overridden: (o) => isOverridden(o.maxDatabankBytes),
    patch: (v) => ({ maxDatabankBytes: v }),
  },
  {
    id: "maxImageBytes",
    label: ADMIN_IMAGE_SIZE_CAP_NAME,
    hint: "Max size of any image the server takes in: avatar, background and gallery uploads, and every generated or fetched image. Lowering it to shrink generated images also refuses larger uploads.",
    step: 1_000_000,
    min: MAX_IMAGE_BYTES_FLOOR,
    max: MAX_IMAGE_BYTES_CEIL,
    read: (r) => r.maxImageBytes,
    overridden: (o) => isOverridden(o.maxImageBytes),
    patch: (v) => ({ maxImageBytes: v }),
  },
  {
    id: "promptCacheMinDepth",
    label: ADMIN_PROMPT_CACHE_DEPTH_NAME,
    hint: "How many of the newest exchanges stay OUT of the Anthropic prompt cache. 0 uses each turn's own computed minimum. A value deeper than a conversation disables caching for that chat entirely. Raise it sparingly.",
    step: 1,
    min: PROMPT_CACHE_MIN_DEPTH_FLOOR,
    max: PROMPT_CACHE_DEPTH_CEIL,
    read: (r) => r.promptCacheMinDepth,
    overridden: (o) => isOverridden(o.promptCacheMinDepth),
    patch: (v) => ({ promptCacheMinDepth: v }),
  },
];

type Draft = Record<string, string>;

function toDraft(resolved: EffectiveAppConfig): Draft {
  const out: Draft = {};
  for (const knob of KNOBS) {
    out[knob.id] = String(knob.read(resolved));
  }
  return out;
}

/** The section's own suspense/error boundary so it is self-contained. */
export function SystemTuningSection({ anchorId, sectionId }: { readonly anchorId: string; readonly sectionId: string }): ReactElement {
  const firstBootRows = useFirstBootRows({ wide: 13, narrow: 16 });
  return (
    // RESERVED — the other of the two LONGEST admin knob stacks.
    <QueryBoundary
      resetKeys={[]}
      fallback={<SkeletonRows count={5} />}
      renderError={(_error, retry): ReactElement => <QueryErrorState label="system tuning: administrators only" onRetry={retry} />}
      reserveRows={firstBootRows}
      reserveKey="config.admin.systemTuning"
    >
      <SystemTuningBody anchorId={anchorId} sectionId={sectionId} />
    </QueryBoundary>
  );
}

function SystemTuningBody({ anchorId, sectionId }: { readonly anchorId: string; readonly sectionId: string }): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const { data } = useSuspenseQuery(trpc.settings.getAppSettingsWithOverrides.queryOptions());
  const save = useUpdateAppOverrides({ trpc, invalidation, failureShownInline: "the admin section's save error line" });

  const resolved = data.resolved;
  const overrides = data.overrides;
  const [draft, setDraft] = useState<Draft>(() => toDraft(resolved));

  // A knob is dirty when its finite draft differs from the effective baseline. A blank/non-finite draft is
  // never dirty (Save stays disabled), so a wipe-triggering value never reaches the write path.
  const dirtyKnobs = KNOBS.filter((knob) => {
    const n = draftNumber(draft[knob.id] ?? "");
    return Number.isFinite(n) && n !== knob.read(resolved);
  });
  const dirty = dirtyKnobs.length > 0;
  const anyOverridden = KNOBS.some((knob) => knob.overridden(overrides));
  const invalid = KNOBS.some((knob) => !Number.isFinite(draftNumber(draft[knob.id] ?? "")));
  useReportSaveStatus(sectionId, saveStateOf(save.isPending, save.error !== null, { dirty, invalid }));

  // Merge every dirty knob's sparse patch into ONE partial; nested setting groups retain untouched siblings.
  const onSave = (): void => {
    const partial: AppSettings = {};
    for (const knob of dirtyKnobs) {
      Object.assign(partial, deepMergePatch(partial, knob.patch(draftNumber(draft[knob.id] ?? ""))));
    }
    save.mutateAsync({ partial }).catch(rethrowUnlessTrpcFailure);
  };
  // Reset clears every override this section owns to the deployment floor.
  const onReset = (): void => {
    save
      .mutateAsync({
        partial: {
          promptTransformDeadlineMs: null,
          catalogRefreshIntervalMs: null,
          imageVariantQuality: null,
          maxDatabankBytes: null,
          maxImageBytes: null,
          promptCacheMinDepth: null,
        },
      })
      // Re-sync the local draft to the RESOLVED floor the reset returned so each input VALUE flips to its
      // default alongside the "Using the deployment default" copy — otherwise the input keeps the stale typed
      // value (side-eye P2). `useState` runs its initializer once; the mutation result is the server truth.
      .then((resolvedAfter) => setDraft(toDraft(resolvedAfter)))
      .catch(rethrowUnlessTrpcFailure);
  };

  return (
    <Section divider={true} heading={SYSTEM_TUNING_SUBCATEGORY.label} id={anchorId}>
      <Stack gap="field">
        <Text voice="label" ink="muted" prose={true} cap="prose">
          Deployment-wide runtime tuning. Each applies live (per request / batch / check). Absent knobs run on the deployment floor.
        </Text>
        <SettingRowGroup>
          {KNOBS.map((knob) => (
            <AdminOverrideField
              key={knob.id}
              label={knob.label}
              hint={knob.hint}
              value={draft[knob.id] ?? ""}
              onChange={(next): void => setDraft((d) => ({ ...d, [knob.id]: next }))}
              overridden={knob.overridden(overrides)}
              // `resolved` is floor ⊕ override — the FLOOR only while this knob has no stored override. Once it
              // has one the floor is unrecoverable from this read, so the row points at Reset instead of naming
              // the override as its own default (SET-SEAMS §4).
              floorValue={envFloor(knob.overridden(overrides), knob.read(resolved))}
              min={knob.min}
              {...(knob.max === undefined ? {} : { max: knob.max })}
              step={knob.step}
            />
          ))}
        </SettingRowGroup>
        {/* The prompt-cache knob's clamp, ALWAYS visible (the D126 teaching-copy rider): a `hint` is
            hover-only chrome, and "the number I typed is not the number in use" is exactly the surprise a
            tooltip cannot carry. */}
        <Text voice="gloss" prose={true} cap="prose">
          The prompt-cache depth floor only ever moves the cache breakpoint DEEPER. Each turn already computes the shallowest depth that is safe for it, and
          keeps that when it is deeper than this number, so a smaller value here changes nothing, and a turn whose prompt is still shifting is never cached at
          all. Raise it if you see cache writes on turns that should have been reads.
        </Text>
        <AdminOverrideResetRow
          sectionLabel={SYSTEM_TUNING_SUBCATEGORY.label}
          dirty={dirty}
          anyOverridden={anyOverridden}
          saving={save.isPending}
          error={save.error}
          onSave={onSave}
          onReset={onReset}
        />
      </Stack>
    </Section>
  );
}

/** Deep-merge sparse AppSettings patches so knobs targeting the same nested object retain their siblings
 *  before the single mutateAsync. Plain-object values merge; a scalar or array replaces. */
function deepMergePatch(base: AppSettings, patch: AppSettings): AppSettings {
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    const baseValue = out[key];
    out[key] =
      value !== null && typeof value === "object" && !Array.isArray(value) && baseValue !== null && typeof baseValue === "object" && !Array.isArray(baseValue)
        ? deepMergePatch(baseValue, value as AppSettings)
        : value;
  }
  return out;
}
