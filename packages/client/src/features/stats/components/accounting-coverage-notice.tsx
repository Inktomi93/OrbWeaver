import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@orb/ui/collapsible";
import { Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import {
  ACCOUNTING_AVERAGES_TEXT,
  ACCOUNTING_COUNTED_ITEMS,
  ACCOUNTING_COUNTED_NAME,
  ACCOUNTING_COVERAGE_NAME,
  ACCOUNTING_IDENTITY_TEXT,
  ACCOUNTING_NOT_COUNTED_ITEMS,
  ACCOUNTING_NOT_COUNTED_NAME,
  ACCOUNTING_PRICES_TEXT,
  ACCOUNTING_RETENTION_TEXT,
  ACCOUNTING_SUMMARY_TEXT,
  accountingScopeText,
} from "../lib/analytics-copy.ts";

/** One named list of the disclosure: its name as a lead, then one item per line. */
function AccountingList({ name, items }: { readonly name: string; readonly items: readonly string[] }): ReactElement {
  return (
    <Stack gap="tight">
      <Text voice="quiet">{name}</Text>
      <Stack role="list" aria-label={name} gap="tight">
        {items.map((item) => (
          <Text key={item} role="listitem" voice="quiet">
            {item}
          </Text>
        ))}
      </Stack>
    </Stack>
  );
}

/** Keep the accounting boundary visible in each pane; its disclosure carries the complete local explanation. */
export function AccountingCoverageNotice({ characterOnly = false }: { readonly characterOnly?: boolean }): ReactElement {
  return (
    <Stack gap="field" data-slot="accounting-coverage" role="note">
      <Text voice="label">{ACCOUNTING_IDENTITY_TEXT}</Text>
      <Text voice="quiet" cap="prose">
        {ACCOUNTING_SUMMARY_TEXT}
      </Text>
      <Collapsible>
        <CollapsibleTrigger>{ACCOUNTING_COVERAGE_NAME}</CollapsibleTrigger>
        <CollapsiblePanel>
          <Stack gap="field">
            <Text voice="quiet" cap="prose">
              {ACCOUNTING_PRICES_TEXT}
            </Text>
            <AccountingList name={ACCOUNTING_COUNTED_NAME} items={ACCOUNTING_COUNTED_ITEMS} />
            <AccountingList name={ACCOUNTING_NOT_COUNTED_NAME} items={ACCOUNTING_NOT_COUNTED_ITEMS} />
            <Text voice="quiet" cap="prose">
              {accountingScopeText(characterOnly)} {ACCOUNTING_RETENTION_TEXT}
            </Text>
            <Text voice="quiet" cap="prose">
              {ACCOUNTING_AVERAGES_TEXT}
            </Text>
          </Stack>
        </CollapsiblePanel>
      </Collapsible>
    </Stack>
  );
}
