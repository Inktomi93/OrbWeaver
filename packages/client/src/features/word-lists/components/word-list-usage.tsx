// Which presets name a list (`wordLists.usage`): the context pane's "Used by presets" section, and the line a delete
// confirm reads, so a delete never silently detaches a preset.

import type { WordListPresetUse } from "@orb/contracts/word-lists";
import type { WordListId } from "@orb/kit/ids";
import { Icon, SlidersHorizontal } from "@orb/ui/icons";
import { Row, Section, Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import { useQuery } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { MutedLine } from "#components";
import { useTRPC } from "#data";
import { PRESET_USES_JOIN, presetUseText, WORD_USED_BY_EMPTY } from "#lib";

function presetCount(n: number): string {
  return `${String(n)} preset${n === 1 ? "" : "s"}`;
}

/** The sentence a delete confirm reads: the presets that stop using the list, or nothing when none name it. */
export function WordListUsageLine({ listId }: { readonly listId: WordListId }): ReactElement | null {
  const trpc = useTRPC();
  const presets = useQuery(trpc.wordLists.usage.queryOptions({ id: listId })).data?.presets;
  if (presets === undefined || presets.length === 0) {
    return null;
  }
  return <Text>{`${presetCount(presets.length)} will stop using it: ${presets.map(presetUseText).join(PRESET_USES_JOIN)}.`}</Text>;
}

/** The context pane's first section: every preset that names the list. */
export function WordListUsedBy({ presets }: { readonly presets: readonly WordListPresetUse[] }): ReactElement {
  return (
    <Section data-slot="word-list-used-by" kicker={`Used by presets · ${String(presets.length)}`}>
      {presets.length === 0 ? (
        <MutedLine>{WORD_USED_BY_EMPTY}</MutedLine>
      ) : (
        <Stack gap="tight">
          {presets.map((use) => (
            <Row align="center" gap="field" key={use.id} minWidth="shrinks">
              <Icon icon={SlidersHorizontal} size="xs" />
              <Text as="span" truncate={true}>
                {presetUseText(use)}
              </Text>
            </Row>
          ))}
        </Stack>
      )}
    </Section>
  );
}
