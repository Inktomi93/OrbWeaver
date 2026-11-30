// Fork a plugin into a new session (D365): the user names the session and picks what to fork from, a shipped example or
// one of their own installs. An example forks its authored source and an install forks the files it was built into, so each
// choice says which. A seeded example the user still holds is listed once, as the example. The fork opens in the Den the
// moment it exists.

import { BUDDY_SESSION_NAME_MAX } from "@orb/contracts/buddy";
import { Field } from "@orb/ui/field";
import { Input } from "@orb/ui/input";
import { Stack } from "@orb/ui/layout";
import { RadioGroupPicker, RadioGroupPickerItem } from "@orb/ui/radio-group";
import { Heading, Text } from "@orb/ui/text";
import type { inferInput } from "@trpc/tanstack-react-query";
import type { ReactElement } from "react";
import { useId, useState } from "react";
import { FormDialogPopup, FormDialogRoot, QueryBoundary } from "#components";
import type { Trpc } from "#data";
import { QueryErrorState, SkeletonRows, useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { rethrowUnlessTrpcFailure, useOpenRequests } from "#lib";
import { selectBuddySession } from "#state";
import { useForkBuddyPlugin } from "../hooks/use-fork-mutations.ts";
import { denForkRequests } from "../lib/den-fork-requests.ts";
import {
  FORK_DIALOG_DESCRIPTION,
  FORK_DIALOG_TITLE,
  FORK_EXAMPLES_TAB,
  FORK_INSTALL_NOTE,
  FORK_INSTALLS_EMPTY,
  FORK_INSTALLS_TAB,
  FORK_NAME_LABEL,
  FORK_NEEDS_SOURCE,
  FORK_SOURCE_LABEL,
  FORK_SUBMIT,
} from "../lib/fork-copy.ts";

type ForkSource = inferInput<Trpc["buddy"]["forkPlugin"]>["source"];

interface ForkChoice {
  /** The picker's value: the kind and the identity the fork door takes, in one string. */
  readonly key: string;
  readonly name: string;
  /** What tells this row from the others of its list; absent when every row is the same kind of thing. */
  readonly note?: string;
  readonly source: ForkSource;
}

function ForkPicker({
  heading,
  choices,
  picked,
  onPick,
  empty,
  idPrefix,
}: {
  readonly heading: string;
  readonly choices: readonly ForkChoice[];
  readonly picked: string | null;
  readonly onPick: (choice: ForkChoice) => void;
  readonly empty: string | null;
  readonly idPrefix: string;
}): ReactElement {
  const headingId = `${idPrefix}-heading`;
  return (
    <Stack gap="tight">
      <Heading level={3} voice="kicker" id={headingId}>
        {heading}
      </Heading>
      {choices.length === 0 && empty !== null ? (
        <Text voice="quiet">{empty}</Text>
      ) : (
        <RadioGroupPicker
          aria-labelledby={headingId}
          value={picked}
          onValueChange={(value): void => {
            const choice = choices.find((entry) => entry.key === value);
            if (choice !== undefined) {
              onPick(choice);
            }
          }}
        >
          {choices.map((choice) => (
            <RadioGroupPickerItem
              key={choice.key}
              value={choice.key}
              idPrefix={`${idPrefix}-${choice.key}`}
              label={choice.name}
              description={choice.note}
              shape="none"
            />
          ))}
        </RadioGroupPicker>
      )}
    </Stack>
  );
}

// The two source reads, drawn as one list of choices. Read inside the dialog's QueryBoundary, which owns loading and failure.
function ForkSources({ picked, onPick }: { readonly picked: ForkChoice | null; readonly onPick: (choice: ForkChoice) => void }): ReactElement {
  const trpc = useTRPC();
  const { data: examples } = useSuspenseQuery(trpc.buddy.examples.queryOptions());
  const { data: installs } = useSuspenseQuery(trpc.plugin.list.queryOptions());
  const ids = useId();
  const exampleChoices: readonly ForkChoice[] = examples.map((example) => ({
    key: `showcase:${example.slug}`,
    name: example.name,
    source: { kind: "showcase", slug: example.slug },
  }));
  const installChoices: readonly ForkChoice[] = installs
    .filter((plugin) => plugin.updateSource !== "showcase")
    .map((plugin) => ({
      key: `install:${plugin.id}`,
      name: plugin.name,
      note: `${plugin.version}. ${FORK_INSTALL_NOTE}`,
      source: { kind: "install", pluginId: plugin.id },
    }));
  return (
    <Stack gap="block">
      <ForkPicker heading={FORK_EXAMPLES_TAB} choices={exampleChoices} picked={picked?.key ?? null} onPick={onPick} empty={null} idPrefix={`${ids}-examples`} />
      <ForkPicker
        heading={FORK_INSTALLS_TAB}
        choices={installChoices}
        picked={picked?.key ?? null}
        onPick={onPick}
        empty={FORK_INSTALLS_EMPTY}
        idPrefix={`${ids}-installs`}
      />
    </Stack>
  );
}

function ForkPopup({ onClose }: { readonly onClose: () => void }): ReactElement {
  const trpc = useTRPC();
  const fork = useForkBuddyPlugin({ trpc, invalidation: useInvalidation() });
  const [picked, setPicked] = useState<ForkChoice | null>(null);
  // The session takes the plugin's name until the user types one of their own.
  const [typed, setTyped] = useState<string | null>(null);
  const shown = typed ?? picked?.name ?? "";
  const name = shown.trim();
  return (
    <FormDialogPopup
      title={FORK_DIALOG_TITLE}
      description={FORK_DIALOG_DESCRIPTION}
      submit={{
        label: FORK_SUBMIT,
        disabled: picked === null || name === "",
        loading: fork.isPending,
        onSubmit: (): void => {
          if (picked === null) {
            return;
          }
          // useForkBuddyPlugin carries its errorToast.
          fork
            .mutateAsync({ name, source: picked.source })
            .then((created) => {
              selectBuddySession(created.id);
              onClose();
            })
            .catch(rethrowUnlessTrpcFailure);
        },
      }}
    >
      <Stack gap="block">
        <Field label={FORK_NAME_LABEL}>
          <Input value={shown} maxLength={BUDDY_SESSION_NAME_MAX} onValueChange={setTyped} />
        </Field>
        <QueryBoundary
          resetKeys={[]}
          fallback={<SkeletonRows count={4} shape="line" />}
          renderError={(_error, retry): ReactElement => <QueryErrorState label={FORK_SOURCE_LABEL} onRetry={retry} />}
        >
          <ForkSources picked={picked} onPick={setPicked} />
        </QueryBoundary>
        {picked === null ? (
          <Text voice="gloss" ink="muted">
            {FORK_NEEDS_SOURCE}
          </Text>
        ) : null}
      </Stack>
    </FormDialogPopup>
  );
}

/** The Den's Fork a plugin: the dialog and the trigger its caller draws. */
export function DenFork({ trigger }: { readonly trigger: ReactElement }): ReactElement {
  const [open, setOpen] = useState(false);
  useOpenRequests(denForkRequests, (): void => setOpen(true));
  return (
    <FormDialogRoot open={open} onOpenChange={setOpen} trigger={trigger}>
      <ForkPopup
        onClose={(): void => {
          setOpen(false);
        }}
      />
    </FormDialogRoot>
  );
}
