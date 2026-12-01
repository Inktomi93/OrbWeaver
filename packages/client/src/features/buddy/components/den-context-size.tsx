// The buddy's context size (D366): how much of a session it keeps in view, a setting only its user sees. The field holds
// what the user asked for and shows the model's window as its placeholder, because blank means the window. It saves when a
// value is committed, as every field on a settings page that has no Save does. A size past the window is clamped by the
// server, and the line beside the field says so with the server's own reason.

import { Button } from "@orb/ui/button";
import { Row, Section, Stack } from "@orb/ui/layout";
import { NumberField } from "@orb/ui/number-field";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { useState } from "react";
import { useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { AUTOSAVE_SAVED_TEXT } from "#forms/editor";
import { rethrowUnlessTrpcFailure } from "#lib";
import { useSetBuddyContextSize } from "../hooks/use-buddy-mutations.ts";
import { CONTEXT_SIZE_DEFAULT, CONTEXT_SIZE_HEADING, CONTEXT_SIZE_NAME, CONTEXT_SIZE_NOTE, contextSizeReadout } from "../lib/buddy-copy.ts";

// The step is the field's smallest unit, so every whole token count is a valid size; the large step is the coarse jump.
const CONTEXT_LARGE_STEP = 1000;

export function DenContextSize(): ReactElement {
  const trpc = useTRPC();
  const setSize = useSetBuddyContextSize({ trpc, invalidation: useInvalidation() });
  const { data: context } = useSuspenseQuery(trpc.buddy.context.queryOptions({}));
  const [tokens, setTokens] = useState(context.requested);
  const readout = contextSizeReadout(context.size, context.window);
  // The size the last save landed on; the field says Saved beside itself until it is edited away from that.
  const [landed, setLanded] = useState<number | null | undefined>(undefined);
  const saved = landed !== undefined && landed === tokens;
  const save = (next: number | null): void => {
    // useSetBuddyContextSize carries its errorToast.
    setSize
      .mutateAsync({ tokens: next === null ? null : Math.round(next) })
      .then(() => {
        setLanded(next);
      })
      .catch(rethrowUnlessTrpcFailure);
  };
  return (
    <Section level={2} kicker={CONTEXT_SIZE_HEADING} data-slot="den-context-size">
      <Stack gap="field">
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
              onValueCommitted={(committed): void => {
                // A commit that restates what is stored writes nothing.
                if (committed !== context.requested) {
                  save(committed);
                }
              }}
            />
          </Stack>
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
          {saved ? (
            <Text voice="label" role="status" data-slot="den-context-saved">
              {AUTOSAVE_SAVED_TEXT}
            </Text>
          ) : null}
        </Row>
        {readout === null ? null : (
          <Text voice="gloss" ink="muted">
            {readout}
          </Text>
        )}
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
