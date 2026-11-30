// The buddy's context size (D366): how much of a session it keeps in view, a setting only its user sees. The field holds
// what the user asked for and shows the model's window as its placeholder, because blank means the window. A size past the
// window is clamped by the server, and the line beside the field says so with the server's own reason.

import { Button } from "@orb/ui/button";
import { Row, Section, Stack } from "@orb/ui/layout";
import { NumberField } from "@orb/ui/number-field";
import { Text } from "@orb/ui/text";
import type { ReactElement, SubmitEvent } from "react";
import { useState } from "react";
import { useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { rethrowUnlessTrpcFailure } from "#lib";
import { useSetBuddyContextSize } from "../hooks/use-buddy-mutations.ts";
import { CONTEXT_SIZE_DEFAULT, CONTEXT_SIZE_HEADING, CONTEXT_SIZE_NAME, CONTEXT_SIZE_NOTE, CONTEXT_SIZE_SAVE, contextSizeReadout } from "../lib/buddy-copy.ts";

// The step is the field's smallest unit, so every whole token count is a valid size; the large step is the coarse jump.
const CONTEXT_LARGE_STEP = 1000;

export function DenContextSize(): ReactElement {
  const trpc = useTRPC();
  const setSize = useSetBuddyContextSize({ trpc, invalidation: useInvalidation() });
  const { data: context } = useSuspenseQuery(trpc.buddy.context.queryOptions({}));
  const [tokens, setTokens] = useState(context.requested);
  const save = (next: number | null): void => {
    // useSetBuddyContextSize carries its errorToast.
    setSize.mutateAsync({ tokens: next === null ? null : Math.round(next) }).catch(rethrowUnlessTrpcFailure);
  };
  return (
    <Section level={2} kicker={CONTEXT_SIZE_HEADING} data-slot="den-context-size">
      <Stack gap="field">
        <form
          aria-label={CONTEXT_SIZE_HEADING}
          onSubmit={(event: SubmitEvent<HTMLFormElement>): void => {
            event.preventDefault();
            save(tokens);
          }}
        >
          <Row gap="field" align="end" wrap={true}>
            <Stack gap="tight">
              <Text voice="label" aria-hidden={true}>
                {CONTEXT_SIZE_NAME}
              </Text>
              <NumberField
                aria-label={CONTEXT_SIZE_NAME}
                placeholder={context.window.toLocaleString()}
                min={1}
                step={1}
                largeStep={CONTEXT_LARGE_STEP}
                value={tokens}
                onValueChange={setTokens}
              />
            </Stack>
            <Button type="submit" size="sm" loading={setSize.isPending}>
              {CONTEXT_SIZE_SAVE}
            </Button>
            {context.requested === null ? null : (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={setSize.isPending}
                onClick={(): void => {
                  setTokens(null);
                  save(null);
                }}
              >
                {CONTEXT_SIZE_DEFAULT}
              </Button>
            )}
          </Row>
        </form>
        <Text voice="gloss" ink="muted">
          {contextSizeReadout(context.size, context.window)}
        </Text>
        {context.clampReason === null ? null : (
          <Text voice="gloss" tone="warning" role="status">
            {context.clampReason}
          </Text>
        )}
        <Text voice="gloss" ink="muted" cap="prose">
          {CONTEXT_SIZE_NOTE}
        </Text>
      </Stack>
    </Section>
  );
}
