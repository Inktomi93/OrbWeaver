// The one control that switches off every rule the familiar made (D364). It shows only where this list holds a
// familiar-made rule, and it acts on all of the user's familiar-made rules in every scope, so its settle repaints every
// rule list. With all of them already off it stays, disabled, and says why.

import { Button } from "@orb/ui/button";
import { Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { ReactElement } from "react";
import { useId } from "react";
import type { Trpc } from "#data";
import { useInvalidation, useTRPC } from "#data";
import { FAMILIAR_RULES_ALL_OFF_LINE, FAMILIAR_RULES_OFF_HELP, FAMILIAR_RULES_OFF_NAME, isFamiliarRule } from "../lib/rule-copy.ts";
import { useDisableFamiliarRules } from "../lib/rule-mutations.ts";

type Rule = inferOutput<Trpc["automation"]["listRules"]>[number];

export function FamiliarRulesControl({ rules }: { readonly rules: readonly Rule[] }): ReactElement | null {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const disable = useDisableFamiliarRules({ trpc, invalidation });
  const reasonId = useId();
  const familiar = rules.filter(isFamiliarRule);
  if (familiar.length === 0) {
    return null;
  }
  const anyOn = familiar.some((rule) => rule.enabled);
  const gloss = anyOn ? FAMILIAR_RULES_OFF_HELP : FAMILIAR_RULES_ALL_OFF_LINE;
  return (
    <Stack gap="tight">
      <Button
        variant="outline"
        size="sm"
        disabled={!anyOn}
        // The press that turns the last rule off disables this button; it keeps its focus instead of dropping it to the page.
        focusableWhenDisabled={true}
        aria-describedby={anyOn ? undefined : reasonId}
        loading={disable.isPending}
        onClick={(): void => disable.mutate()}
      >
        {FAMILIAR_RULES_OFF_NAME}
      </Button>
      <Text id={anyOn ? undefined : reasonId} voice="gloss">
        {gloss}
      </Text>
    </Stack>
  );
}
