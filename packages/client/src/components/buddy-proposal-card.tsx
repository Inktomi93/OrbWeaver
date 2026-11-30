// The buddy's approval card (D364): one change the buddy proposed, drawn from the host's own view of it and never from
// the buddy's words. The Settings review of a session's proposal items and the Den's chat area both render it, so the
// user decides on one card wherever it comes from.
//
// ONE BODY PER KIND: BODIES is a record over the proposal kinds, so a kind added to BUDDY_PROPOSAL_KINDS fails `tsc`
// here until it has a body. A body names its target in the words the settings and automation pages use (the catalog's
// own label, the rule's trigger and arm phrases) and shows the value it replaces beside the value it would hold.

import type { BuddyProposalKind } from "@orb/contracts/buddy";
import type { UserSettings } from "@orb/contracts/settings";
import type { CatalogGroup } from "@orb/contracts/settings-catalog";
import { CONFIG_CATALOG, catalogLeavesOf } from "@orb/contracts/settings-catalog";
import type { JsonValue } from "@orb/kit/json";
import { Button } from "@orb/ui/button";
import { Card } from "@orb/ui/card";
import type { CompareBlock } from "@orb/ui/compare-blocks";
import { CompareBlocks } from "@orb/ui/compare-blocks";
import { Row, Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import { useQuery } from "@tanstack/react-query";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { ReactElement } from "react";
import { use } from "react";
import type { Trpc } from "#data";
import { useTRPC } from "#data";
import {
  BUDDY_CARD_APPLY,
  BUDDY_CARD_INSTANCE_NOTE,
  BUDDY_CARD_KEY_NOTE,
  BUDDY_CARD_KIND_LABEL,
  BUDDY_CARD_REJECT,
  BUDDY_CARD_RULE_NOTE,
  BUDDY_CARD_VALUE_WORD,
  buddyCardApplyName,
  buddyCardEndpointLine,
  buddyCardRejectName,
  ruleGloss,
  ruleScopeLabel,
} from "#lib";
import type { ConfigSectionContribution } from "#state";
import { configSectionRegistryContext } from "#state";

/** One proposed change as the server renders it for review: a chat-area draft and a session's proposal item share it. */
export type BuddyProposalCardData = inferOutput<Trpc["buddy"]["reviewDrafts"]>["drafts"][number];
type CardOf<K extends BuddyProposalKind> = Extract<BuddyProposalCardData, { readonly kind: K }>;

// A leaf the catalog holds for every setting the buddy may propose, which `buddy-served.contract.test.ts` keeps true.
function catalogLabel(found: { readonly group: string; readonly sub: string; readonly setting: string } | undefined, name: string): string {
  const groups: Readonly<Record<string, CatalogGroup>> = CONFIG_CATALOG;
  const leaf = found === undefined ? undefined : groups[found.group]?.[found.sub]?.settings?.[found.setting];
  if (leaf === undefined) {
    throw new Error(`the settings catalog holds no row for ${name}`);
  }
  return leaf.label;
}

function userSettingLabel(section: string, key: string): string {
  return catalogLabel(catalogLeavesOf(CONFIG_CATALOG, { section, key })[0], `${section}.${key}`);
}

// An instance setting is the admin row whose control writes that app key.
function appSettingLabel(key: string): string {
  for (const [group, sections] of Object.entries<CatalogGroup>(CONFIG_CATALOG)) {
    for (const [sub, section] of Object.entries(sections)) {
      for (const [setting, leaf] of Object.entries(section.settings ?? {})) {
        if (leaf.appKey === key) {
          return catalogLabel({ group, sub, setting }, key);
        }
      }
    }
  }
  return catalogLabel(undefined, key);
}

// The theme setting stores a theme's id, and the themes it can name are the user's own rows, so the catalog cannot hold their names.
const THEME_KEY = "selectedThemeId" satisfies keyof UserSettings["theme"];

type OptionTable = NonNullable<ConfigSectionContribution["nav"]["settings"]>[number]["options"];

function valueText(value: JsonValue, options?: OptionTable): string {
  if (typeof value === "boolean") {
    return value ? BUDDY_CARD_VALUE_WORD.on : BUDDY_CARD_VALUE_WORD.off;
  }
  if (value === null) {
    return BUDDY_CARD_VALUE_WORD.unset;
  }
  return typeof value === "string" ? (options?.find((option) => option.value === value)?.label ?? value) : JSON.stringify(value);
}

/** What a change's value reads as: the word the setting's own control shows for it (the option table the settings page
 *  hands that control), the theme's name for the theme setting, and else the value itself. */
interface ValueWords {
  readonly ofSetting: (change: { readonly section: string; readonly key: string }, value: JsonValue) => string;
  readonly ofInstanceSetting: (key: string, value: JsonValue) => string;
}

function useValueWords(card: BuddyProposalCardData): ValueWords {
  const registry = use(configSectionRegistryContext.Context);
  const trpc = useTRPC();
  const namesTheme = card.kind === "settings" && card.view.some((change) => change.key === THEME_KEY);
  const { data: themes } = useQuery({ ...trpc.settings.listThemes.queryOptions(), enabled: namesTheme });
  const leaves = (registry?.list() ?? []).flatMap((contribution) => contribution.nav.settings?.map((leaf) => ({ contribution, leaf })) ?? []);
  return {
    ofSetting: (change, value): string => {
      if (change.key === THEME_KEY && (typeof value === "string" || value === null)) {
        const theme = value === null ? themes?.find((row) => row.isDefault) : themes?.find((row) => row.id === value);
        if (theme !== undefined) {
          return theme.name;
        }
      }
      const found = catalogLeavesOf(CONFIG_CATALOG, change)[0];
      const own =
        found === undefined
          ? undefined
          : leaves.find(({ contribution, leaf }) => contribution.anchor === found.group && contribution.nav.id === found.sub && leaf.id === found.setting);
      return valueText(value, own?.leaf.options);
    },
    ofInstanceSetting: (key, value): string => valueText(value, leaves.find(({ leaf }) => leaf.appKey === key)?.leaf.options),
  };
}

interface Body {
  /** What the card is about, for its buttons' names. */
  readonly title: string;
  readonly blocks: readonly CompareBlock[];
  /** Lines under the change: what applying it does that its values do not say. */
  readonly notes: readonly string[];
}

const BODIES: { readonly [K in BuddyProposalKind]: (card: CardOf<K>, words: ValueWords) => Body } = {
  rule: ({ view }) => {
    const title = view.name;
    return {
      title,
      blocks: [
        {
          label: `${title} · ${ruleScopeLabel(view.chatId)}`,
          after: ruleGloss({ ...view, description: view.description ?? null }),
          stateNote: BUDDY_CARD_RULE_NOTE,
        },
      ],
      notes: [],
    };
  },
  settings: ({ view }, words) => {
    const blocks = view.map(
      (change): CompareBlock => ({
        label: userSettingLabel(change.section, change.key),
        before: words.ofSetting(change, change.before),
        after: words.ofSetting(change, change.after),
      }),
    );
    return { title: blocks.map((block) => block.label).join(", "), blocks, notes: [] };
  },
  connection: ({ view }) => {
    const { draft, providerLabel, endpoint, keyNeed } = view;
    const title = draft.label ?? draft.model;
    return {
      title,
      blocks: [{ label: title, after: `${providerLabel} · ${draft.model}` }],
      notes: [...(endpoint === null ? [] : [buddyCardEndpointLine(endpoint)]), BUDDY_CARD_KEY_NOTE[keyNeed]],
    };
  },
  instanceSettings: ({ view }, words) => {
    const blocks = view.map(
      (change): CompareBlock => ({
        label: appSettingLabel(change.key),
        before: words.ofInstanceSetting(change.key, change.before),
        after: words.ofInstanceSetting(change.key, change.after),
      }),
    );
    return { title: blocks.map((block) => block.label).join(", "), blocks, notes: [BUDDY_CARD_INSTANCE_NOTE] };
  },
};

function bodyOf<K extends BuddyProposalKind>(card: CardOf<K>, words: ValueWords): Body {
  return BODIES[card.kind](card, words);
}

export interface BuddyProposalCardProps {
  readonly card: BuddyProposalCardData;
  readonly onApply: () => void;
  readonly onReject: () => void;
  readonly applying: boolean;
  readonly rejecting: boolean;
}

/** One proposal card: its kind, the change in the host's words, and the user's two answers. */
export function BuddyProposalCard({ card, onApply, onReject, applying, rejecting }: BuddyProposalCardProps): ReactElement {
  const words = useValueWords(card);
  const { title, blocks, notes } = bodyOf(card, words);
  return (
    <Card role="group" aria-label={title} frame="soft" variant="soft" tone="primary" data-slot="buddy-proposal-card" data-kind={card.kind}>
      <Stack gap="row">
        <Text voice="label">{BUDDY_CARD_KIND_LABEL[card.kind]}</Text>
        <CompareBlocks blocks={blocks} />
        {notes.map((note) => (
          <Text key={note} voice="gloss" ink="muted">
            {note}
          </Text>
        ))}
        <Row gap="field" wrap={true}>
          <Button aria-label={buddyCardApplyName(title)} loading={applying} disabled={rejecting} onClick={onApply}>
            {BUDDY_CARD_APPLY}
          </Button>
          <Button aria-label={buddyCardRejectName(title)} variant="outline" loading={rejecting} disabled={applying} onClick={onReject}>
            {BUDDY_CARD_REJECT}
          </Button>
        </Row>
      </Stack>
    </Card>
  );
}
