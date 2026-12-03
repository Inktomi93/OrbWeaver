// The Utility role's preset choice (D304), beside its connection in Model roles. A background task takes only the
// chosen preset's generation params and its reasoning tag pair, never its prompts, so the copy says sampling, not "preset behaviour".
// The picker is the shared role-preset composite: this surface owns only the words of its default arm and the field it stores.

import { HintTrigger } from "@orb/ui/hint-trigger";
import { Row } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { RolePresetSelect } from "#components";
import { useInvalidation, useSuspenseQueries, useTRPC } from "#data";
import { useSetUtilityPreset } from "../hooks/use-connections-mutations.ts";

/** This surface's words: the picker's label (the visible text, its hint subject and its field name) and the labels of
 *  the two arms that mean "this surface's default" and "the chat preset". Plain strings, exported so the CT names the
 *  row by the production words; a component module may export constants but not an object
 *  (`useComponentExportOnlyModules`). */
export const UTILITY_PRESET_LABEL = "Utility preset";
export const UTILITY_PRESET_DEFAULTS_LABEL = "Task defaults";
export const UTILITY_PRESET_SAME_AS_CHAT_LABEL = "Same as chat";

export function UtilityPresetSelect(): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const [{ data: presets }, { data: settings }] = useSuspenseQueries({
    queries: [trpc.preset.list.queryOptions(), trpc.settings.getUserSettings.queryOptions()],
  });
  const setPreset = useSetUtilityPreset({ trpc, invalidation });

  return (
    // The same placement the role rows use: the picker ends the label row, and under one container width it sits below the label.
    <Row align="center" alignBelow="stretch-cq-32" gap="field" indent={true} justify="between" stackBelow="cq-32">
      {/* The hint is a sibling of the label, never inside it, or its name joins the label's. */}
      <Row align="center" minWidth="shrinks" gap="tight" wrap="cq-20">
        <Text className="min-inline-0" voice="label" wrap="word">
          {UTILITY_PRESET_LABEL}
        </Text>
        <HintTrigger
          hint="The sampling summaries, extraction, captions and other background tasks run at. A preset here lends only its sampling settings, never its prompts."
          subject={UTILITY_PRESET_LABEL}
        />
      </Row>
      <Row>
        <RolePresetSelect
          aria-label={UTILITY_PRESET_LABEL}
          layout="hug"
          choice={settings.config.seeds.summarizePreset}
          presets={presets}
          defaults={{ label: UTILITY_PRESET_DEFAULTS_LABEL, description: "Each background task uses its own sampling." }}
          sameAsChat={{ label: UTILITY_PRESET_SAME_AS_CHAT_LABEL, description: "Uses your active chat preset's sampling." }}
          disabled={setPreset.isPending}
          onChoose={(choice): void => {
            setPreset.mutate({ section: "seeds", patch: { summarizePreset: choice } });
          }}
        />
      </Row>
    </Row>
  );
}
