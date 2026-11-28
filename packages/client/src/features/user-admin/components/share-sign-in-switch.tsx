// Start sharing on a just-me install (D255): the owner sets the password the restarted server signs them in with,
// reads in plain words that other devices on the network reach the server after the restart, and confirms. The server
// stores the password before it writes anything; a refusal keeps the dialog open with the server's own sentence.
// Two controlled password inputs — the trivial-input carve-out the reset-password dialog uses.

import { MIN_PASSWORD_LENGTH } from "@orb/contracts/identity";
import { Field } from "@orb/ui/field";
import { Input } from "@orb/ui/input";
import type { ReactElement, RefObject } from "react";
import { useState } from "react";
import { DialogFailure, FormDialogPopup, FormDialogRoot } from "#components";
import { useInvalidation, useTRPC } from "#data";
import { rethrowUnlessTrpcFailure, trpcErrorMessage } from "#lib";
import { useEnableSignIn } from "../hooks/use-share-mutations.ts";
import { SIGN_IN_SWITCH_REACH, SIGN_IN_SWITCH_TITLE } from "../lib/user-admin-names.ts";
import { ShareCode, ShareProse } from "./share-prose.tsx";

const SUBMIT_LABEL = "Set password and restart";
const PENDING_LABEL = "Restarting…";
const TOO_SHORT = `The password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
const MISMATCH = "The two passwords are different.";
const UNKNOWN_FAILURE = "Sign-in was not turned on. Try again.";

export interface ShareSignInSwitchProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The owner's handle: discreet login leaves it off the sign-in page, so the dialog names it. */
  readonly handle: string;
  /** Runs once the server accepted the switch; it restarts after it answers. */
  readonly onSwitched: () => void;
  readonly finalFocus: RefObject<HTMLElement | null>;
}

/** The dialog shell; Base UI unmounts the closed popup, so a reopen never shows a typed password. */
export function ShareSignInSwitch({ open, onOpenChange, handle, onSwitched, finalFocus }: ShareSignInSwitchProps): ReactElement {
  return (
    <FormDialogRoot open={open} onOpenChange={onOpenChange}>
      <SwitchBody handle={handle} onSwitched={onSwitched} finalFocus={finalFocus} />
    </FormDialogRoot>
  );
}

function SwitchBody({ handle, onSwitched, finalFocus }: Pick<ShareSignInSwitchProps, "handle" | "onSwitched" | "finalFocus">): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const enable = useEnableSignIn({ trpc, invalidation });
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  const submit = async (): Promise<void> => {
    if (password.length < MIN_PASSWORD_LENGTH) {
      setProblem(TOO_SHORT);
      return;
    }
    if (password !== repeat) {
      setProblem(MISMATCH);
      return;
    }
    try {
      await enable.mutateAsync({ password });
    } catch (error) {
      rethrowUnlessTrpcFailure(error);
      return;
    }
    onSwitched();
  };

  const edit =
    (set: (value: string) => void) =>
    (value: string): void => {
      set(value);
      setProblem(null);
    };

  return (
    <FormDialogPopup
      title={SIGN_IN_SWITCH_TITLE}
      description={SIGN_IN_SWITCH_REACH}
      finalFocus={finalFocus}
      testKey="shareSignInSwitchDialog"
      submit={{
        label: enable.isPending ? PENDING_LABEL : SUBMIT_LABEL,
        disabled: enable.isPending,
        loading: enable.isPending,
        testKey: "shareSignInSwitchSubmit",
        onSubmit: (): void => void submit().catch(globalThis.reportError),
      }}
    >
      <ShareProse>
        You sign in as <ShareCode>{handle}</ShareCode> with the password below. The sign-in page will not show your handle, so a stranger has to guess both.
      </ShareProse>
      <ShareProse>
        Allow multiple humans and Discreet login turn on. The server restarts, which stops active requests. Over plain http a sign-in from another device
        travels in clear, so put HTTPS in front before you share beyond your own network.
      </ShareProse>
      <Field label="Owner password" description={`At least ${MIN_PASSWORD_LENGTH} characters.`}>
        <Input autoComplete="new-password" type="password" value={password} onValueChange={edit(setPassword)} />
      </Field>
      <Field label="Repeat the password">
        <Input autoComplete="new-password" type="password" value={repeat} onValueChange={edit(setRepeat)} />
      </Field>
      {problem === null ? null : <DialogFailure>{problem}</DialogFailure>}
      {problem === null && enable.error !== null ? <DialogFailure>{trpcErrorMessage(enable.error) ?? UNKNOWN_FAILURE}</DialogFailure> : null}
    </FormDialogPopup>
  );
}
