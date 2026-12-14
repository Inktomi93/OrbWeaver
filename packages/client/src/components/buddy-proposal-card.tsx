// The buddy's approval card (D364): one change the buddy proposed, drawn from the host's own view of it and never from
// the buddy's words. The Settings review of a session's proposal items and the Den's chat area both render it, so the
// user decides on one card wherever it comes from.
//
// ONE BODY PER KIND: BODIES is a record over the proposal kinds, so a kind added to BUDDY_PROPOSAL_KINDS fails `tsc`
// here until it has a body. A body names its target in the words the settings and automation pages use (the catalog's
// own label, the rule's trigger and arm phrases) and shows the value it replaces beside the value it would hold.
//
// A RULE'S DESCRIPTION IS THE FAMILIAR'S WORDS, NOT THE RULE. The buddy writes `description`, and it reads untrusted
// text, so a description can say "posts a greeting" over an arm that spends or reaches the network. The rule body
// shows the trigger and every action from the rule itself, names each action that spends or runs plugin code, and
// sets the description beside them under its own label. Do not let `ruleGloss` back into the change: it prefers the
// description.

import type { AutomationActionType } from "@orb/contracts/automation";
import { SPEND_ARM_TYPES } from "@orb/contracts/automation";
import type { BuddyProposalKind } from "@orb/contracts/buddy";
import type { UserSettings } from "@orb/contracts/settings";
import type { CatalogGroup } from "@orb/contracts/settings-catalog";
import { CONFIG_CATALOG, catalogLeavesOf } from "@orb/contracts/settings-catalog";
import { ruleScopeLabel } from "@orb/kit/ids";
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
  armLabel,
  BUDDY_CARD_APPLY,
  BUDDY_CARD_INSTANCE_NOTE,
  BUDDY_CARD_KEY_NOTE,
  BUDDY_CARD_KIND_LABEL,
  BUDDY_CARD_REJECT,
  BUDDY_CARD_RULE_NOTE,
  BUDDY_CARD_SAYS_LABEL,
  BUDDY_CARD_VALUE_WORD,
  buddyCardApplyName,
  buddyCardEndpointLine,
  buddyCardRejectName,
  buddyCardSpendLine,
  buddyCardToolLine,
  ruleActsLine,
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
  /** What applying it spends or lets reach the network, said plainly and never muted. */
  readonly costs?: readonly string[];
  /** The familiar's own words about the change, shown under their own label beside it. */
  readonly familiarSays?: string | null;
}

type RuleAction = CardOf<"rule">["view"]["actions"][number];

// The spend and reach of one action: plugin code for a tool, a model call for the contract's spend arms, else nothing.
function actionCost(action: RuleAction): string | null {
  if (action.type === "run_tool") {
    return buddyCardToolLine(action.name);
  }
  return (SPEND_ARM_TYPES as readonly AutomationActionType[]).includes(action.type) ? buddyCardSpendLine(armLabel(action.type)) : null;
}

const BODIES: { readonly [K in BuddyProposalKind]: (card: CardOf<K>, words: ValueWords) => Body } = {
  // The rule's name is the familiar's words too, so the card is titled by what the rule does and the name sits with
  // the description under the familiar's own label.
  rule: ({ view }) => {
    const acts = ruleActsLine(view);
    const said = [view.name.trim(), view.description?.trim() ?? ""].filter((part) => part !== "");
    return {
      title: acts,
      blocks: [
        {
          label: ruleScopeLabel(view.chatId),
          after: acts,
          stateNote: BUDDY_CARD_RULE_NOTE,
        },
      ],
      notes: [],
      costs: [...new Set(view.actions.map(actionCost).filter((line) => line !== null))],
      familiarSays: said.length === 0 ? null : said.join(": "),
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
  const { title, blocks, notes, costs = [], familiarSays = null } = bodyOf(card, words);
  return (
    <Card role="group" aria-label={title} frame="soft" variant="soft" tone="primary" data-slot="buddy-proposal-card" data-kind={card.kind}>
      <Stack gap="row">
        <Text voice="label">{BUDDY_CARD_KIND_LABEL[card.kind]}</Text>
        <CompareBlocks blocks={blocks} />
        {costs.map((cost) => (
          <Text key={cost} voice="gloss" tone="warning">
            {cost}
          </Text>
        ))}
        {notes.map((note) => (
          <Text key={note} voice="gloss" ink="muted">
            {note}
          </Text>
        ))}
        {familiarSays === null ? null : (
          <Stack gap="tight" data-slot="buddy-card-familiar-says">
            <Text voice="label">{BUDDY_CARD_SAYS_LABEL}</Text>
            <Text voice="gloss">{familiarSays}</Text>
          </Stack>
        )}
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
