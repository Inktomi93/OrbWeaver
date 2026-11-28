// The Share card's rows before a share starts: each precondition with its verdict and its fix, then the
// Start button, held with a visible reason while any row blocks it. The server re-checks every row on start.
// The seating confirm stays mounted above its row: its write unmounts the row, so a confirm hands focus to Start.
// On a just-me bare-metal install Start is never held: it opens the sign-in switch (D255), which turns password sign-in
// on and restarts; the server refuses it on any other install.

import type { AuthMode } from "@orb/contracts/identity";
import {
  BARE_METAL_ENV_FILE,
  COMPOSE_UP_COMMAND,
  CONTAINER_ENV_FILE,
  ENVIRONMENT_BLOCK_WINS,
  envFileText,
  SETUP_COMMAND,
  signInModeEnvLines,
} from "@orb/contracts/identity";
import { Button } from "@orb/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@orb/ui/collapsible";
import { CopyButton } from "@orb/ui/copy-button";
import { Kbd } from "@orb/ui/kbd";
import { Row, Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { Tone } from "@orb/ui/tokens";
import type { ReactElement, ReactNode, RefObject } from "react";
import { useId, useRef, useState } from "react";
import { ConfirmDialog, StatusChip } from "#components";
import { SkeletonRows } from "#data";
import type { PreconditionRow, ShareStartFailure } from "../lib/share-model.ts";
import { canStartSharing, MODE_NAME, refusalRow, sharePreconditions } from "../lib/share-model.ts";
import { signInSwitchedSentence } from "../lib/user-admin-names.ts";
import { ShareCode, ShareProse } from "./share-prose.tsx";
import { ShareSignInSwitch } from "./share-sign-in-switch.tsx";

/** The lines that switch a container to the one mode a relayed visitor can sign in under. */
const CONTAINER_LOCAL_LINES = envFileText(signInModeEnvLines("local"));

/** The launcher command that starts this box in the local sign-in mode with a relay, without writing `.env`. */
const SHARE_COMMAND = "pnpm start --share";

const MODE_UNMET: Record<AuthMode, string> = {
  "single-user": "Single-user mode has no sign-in, so this server would refuse every friend who comes through the link.",
  "forward-header":
    "Forward-header mode trusts a proxy on this machine to name the user, and the relay also arrives from this machine, so a visitor could claim any account.",
  local: "",
  oidc: "",
};

const VERDICT_BADGE: Record<
  PreconditionRow["verdict"],
  { readonly label: string; readonly tone: Extract<Tone, "success" | "warning" | "neutral" | "destructive"> }
> = {
  met: { label: "Ready", tone: "success" },
  unmet: { label: "Needs a fix", tone: "warning" },
  waiting: { label: "Waiting", tone: "neutral" },
  unchecked: { label: "Checked on start", tone: "neutral" },
  refused: { label: "Refused", tone: "destructive" },
};

const PRECONDITION_LABEL: Record<PreconditionRow["id"], string> = {
  mode: "Sign-in mode",
  owner: "Owner password",
  seating: "Invites and a blank sign-in page",
  relay: "Relay",
};

// The two seating settings, named as their switches above the card name them.
const SEATING_SETTINGS = ["localMultiUser", "discreetLogin"] as const;
type SeatingSetting = (typeof SEATING_SETTINGS)[number];

const SEATING_NAME: Record<SeatingSetting, string> = {
  localMultiUser: "Allow multiple humans",
  discreetLogin: "Discreet login",
};

const SEATING_WHY: Record<SeatingSetting, string> = {
  localMultiUser: "Allow multiple humans lets you seat friends in rooms.",
  discreetLogin: "Discreet login shows a blank sign-in form, so a stranger has to guess the handle as well as the password.",
};

/** The seating settings the share card reads, and the one confirmed write that turns the missing ones on. */
export interface SeatingFacts {
  readonly localMultiUser: boolean;
  readonly discreetLogin: boolean;
  readonly onEnableSeating: () => Promise<void>;
}

export interface SharePreconditionsProps extends SeatingFacts {
  /** Undefined until `/api/auth/config` lands; the rows wait for it. */
  readonly mode: AuthMode | undefined;
  readonly failure: ShareStartFailure | null;
  readonly onStart: () => void;
  readonly starting: boolean;
  /** The Start button, which the card and the seating confirm send focus to. */
  readonly startRef: RefObject<HTMLButtonElement | null>;
  /** Set on a just-me bare-metal install, where Start opens the sign-in switch: the owner's handle, which it names. */
  readonly signInSwitch: { readonly handle: string } | null;
}

/** The rows and the Start button; the rows wait for the sign-in mode. */
export function SharePreconditions({ mode, ...rest }: SharePreconditionsProps): ReactElement {
  if (mode === undefined) {
    return <SkeletonRows count={4} />;
  }
  return <PreconditionList mode={mode} {...rest} />;
}

function PreconditionList({
  mode,
  failure,
  onStart,
  starting,
  startRef,
  localMultiUser,
  discreetLogin,
  onEnableSeating,
  signInSwitch,
}: SharePreconditionsProps & { readonly mode: AuthMode }): ReactElement {
  const blockedId = useId();
  const [switchOpen, setSwitchOpen] = useState(false);
  // Once the server accepted the switch it is restarting, so Start holds and the line below says what happens next.
  const [switched, setSwitched] = useState(false);
  const canSwitch = signInSwitch !== null && !switched;
  // Where the seating confirm returns focus: Start once the write landed and unmounted the row's button; left empty,
  // Base UI's own return goes back to that button on Cancel.
  const seatingReturn = useRef<HTMLElement | null>(null);
  // The confirm keeps the settings it was opened for: the write empties `off` while the dialog is still closing.
  const [seatingAsk, setSeatingAsk] = useState<{ readonly open: boolean; readonly settings: readonly SeatingSetting[] }>({ open: false, settings: [] });
  const rows = sharePreconditions({ mode, localMultiUser, discreetLogin, refusal: failure?.code ?? null });
  const ready = canStartSharing(rows);
  const seating: Record<SeatingSetting, boolean> = { localMultiUser, discreetLogin };
  const off = SEATING_SETTINGS.filter((setting) => !seating[setting]);
  return (
    <Stack gap="field">
      <Stack gap="block" role="list" aria-label="Before you share">
        {rows.map((row) => (
          <PreconditionItem
            key={row.id}
            row={row}
            mode={mode}
            switchable={signInSwitch !== null}
            failure={failure !== null && refusalRow(failure.code) === row.id ? failure : null}
            seatingOff={off}
            onFixSeating={(): void => {
              seatingReturn.current = null;
              setSeatingAsk({ open: true, settings: off });
            }}
          />
        ))}
      </Stack>
      <Stack gap="tight">
        <Row gap="field" align="center" wrap={true}>
          <Button
            ref={startRef}
            type="button"
            size="sm"
            disabled={!(ready || canSwitch)}
            focusableWhenDisabled={true}
            aria-describedby={ready || canSwitch ? undefined : blockedId}
            loading={starting}
            onClick={canSwitch ? (): void => setSwitchOpen(true) : onStart}
          >
            Start sharing
          </Button>
        </Row>
        {switched && signInSwitch !== null ? (
          <ShareProse id={blockedId} role="status">
            {signInSwitchedSentence(signInSwitch.handle)}
          </ShareProse>
        ) : null}
        {ready || canSwitch || switched ? null : <ShareProse id={blockedId}>{HELD_REASON}</ShareProse>}
      </Stack>
      {signInSwitch === null ? null : (
        <ShareSignInSwitch
          open={switchOpen}
          onOpenChange={setSwitchOpen}
          handle={signInSwitch.handle}
          finalFocus={startRef}
          onSwitched={(): void => {
            setSwitched(true);
            setSwitchOpen(false);
          }}
        />
      )}
      <ConfirmDialog
        open={seatingAsk.open}
        onOpenChange={(open): void => setSeatingAsk({ open, settings: seatingAsk.settings })}
        title={`Turn on ${seatingNames(seatingAsk.settings)}?`}
        description={`${seatingReasons(seatingAsk.settings)} ${seatingAsk.settings.length === 1 ? "It stays" : "Both stay"} on after sharing stops.`}
        confirmLabel={seatingActionLabel(seatingAsk.settings)}
        confirmTone="primary"
        onConfirm={(): Promise<void> =>
          onEnableSeating().then((): void => {
            seatingReturn.current = startRef.current;
          })
        }
        finalFocus={seatingReturn}
      />
    </Stack>
  );
}

// Why Start is held.
const HELD_REASON = `Fix every row marked ${VERDICT_BADGE.unmet.label} first; a waiting row clears when the row above it does.`;

function seatingNames(off: readonly SeatingSetting[]): string {
  return off.map((setting) => SEATING_NAME[setting]).join(" and ");
}

function seatingReasons(off: readonly SeatingSetting[]): string {
  return off.map((setting) => SEATING_WHY[setting]).join(" ");
}

/** "Turn both on" only when both are off; one setting is named. */
function seatingActionLabel(off: readonly SeatingSetting[]): string {
  const [only] = off;
  return off.length === 1 && only !== undefined ? `Turn on ${SEATING_NAME[only]}` : "Turn both on";
}

interface PreconditionItemProps {
  readonly row: PreconditionRow;
  readonly mode: AuthMode;
  /** Start opens the sign-in switch here, so the mode row says that instead of the launcher command. */
  readonly switchable: boolean;
  readonly failure: ShareStartFailure | null;
  readonly seatingOff: readonly SeatingSetting[];
  readonly onFixSeating: () => void;
}

function PreconditionItem({ row, mode, switchable, failure, seatingOff, onFixSeating }: PreconditionItemProps): ReactElement {
  return (
    <Stack gap="tight" role="listitem" data-precondition={row.id} data-verdict={row.verdict}>
      <Row gap="field" align="center" wrap={true}>
        <Text voice="label">{PRECONDITION_LABEL[row.id]}</Text>
        <StatusChip status={row.verdict} vocabulary={VERDICT_BADGE} />
      </Row>
      {/* The server's refusal names its own fix, so it replaces the row's standing detail; `alert` because it lands
          after the press while the status line above still reads Not sharing. */}
      {failure === null ? (
        <PreconditionDetail row={row} mode={mode} switchable={switchable} seatingOff={seatingOff} onFixSeating={onFixSeating} />
      ) : (
        <ShareProse role="alert">{`Sharing was refused. ${failure.message}`}</ShareProse>
      )}
    </Stack>
  );
}

function PreconditionDetail({ row, mode, switchable, seatingOff, onFixSeating }: Omit<PreconditionItemProps, "failure">): ReactNode {
  const id: PreconditionRow["id"] = row.id;
  switch (id) {
    case "mode":
      return row.verdict === "met" ? <ShareProse>Visitors sign in through {MODE_NAME[mode]}.</ShareProse> : <ModeFix mode={mode} switchable={switchable} />;
    case "owner":
      return <ShareProse>{ownerSentence(row.verdict, switchable)}</ShareProse>;
    case "seating":
      return row.verdict === "met" ? (
        <ShareProse>Friends can be seated in rooms, and the sign-in page names no account.</ShareProse>
      ) : (
        <SeatingFix off={seatingOff} onFix={onFixSeating} />
      );
    case "relay":
      return <ShareProse>The first share downloads the relay program and runs it only if it matches its pinned checksum.</ShareProse>;
    default: {
      const exhaustive: never = id;
      return exhaustive;
    }
  }
}

function ownerSentence(verdict: PreconditionRow["verdict"], switchable: boolean): string {
  if (verdict !== "waiting") {
    return "You signed in with it, so no stranger can claim this server through the link.";
  }
  return switchable
    ? "Start sharing asks for it first and stores it before the restart, so the server never runs without one."
    : "After the switch to the local mode, this browser opens the setup screen, where you set the owner password before anything is shared.";
}

// The one action first: the launcher command that shares this box. The permanent switch and the container's
// lines are for the operator who runs the box another way, so they fold behind a disclosure.
function ModeFix({ mode, switchable }: { readonly mode: AuthMode; readonly switchable: boolean }): ReactElement {
  return (
    <Stack gap="tight">
      <ShareProse>{MODE_UNMET[mode]}</ShareProse>
      {switchable ? (
        <ShareProse>Start sharing turns on sign-in for good: you set the owner password, and the server restarts in the local sign-in mode.</ShareProse>
      ) : (
        <>
          <ShareProse>To share, stop the server and start it again with the command below, which also starts the relay.</ShareProse>
          <CopyButton text={SHARE_COMMAND} what={`the command ${SHARE_COMMAND}`}>
            <Kbd size="command">{SHARE_COMMAND}</Kbd>
          </CopyButton>
        </>
      )}
      <Collapsible data-share-detail="mode">
        <CollapsibleTrigger>Other ways: a permanent switch, or Docker</CollapsibleTrigger>
        <CollapsiblePanel>
          <Stack gap="tight">
            <ShareProse>
              <ShareCode>{SHARE_COMMAND}</ShareCode> uses the local sign-in mode for that run only and leaves <ShareCode>{BARE_METAL_ENV_FILE}</ShareCode> as it
              is. <ShareCode>{SETUP_COMMAND}</ShareCode>, under Who can sign in, changes the mode for every run.
            </ShareProse>
            <ShareProse>
              In Docker, put the lines below in <ShareCode>{CONTAINER_ENV_FILE}</ShareCode>, then run <ShareCode>{COMPOSE_UP_COMMAND}</ShareCode>.{" "}
              {ENVIRONMENT_BLOCK_WINS}
            </ShareProse>
            <CopyButton text={CONTAINER_LOCAL_LINES} what="the container env file lines">
              <Text voice="code" className="min-inline-0" whitespace="preWrap" wrap="anywhere">
                {CONTAINER_LOCAL_LINES}
              </Text>
            </CopyButton>
          </Stack>
        </CollapsiblePanel>
      </Collapsible>
    </Stack>
  );
}

function SeatingFix({ off, onFix }: { readonly off: readonly SeatingSetting[]; readonly onFix: () => void }): ReactElement {
  return (
    <Stack gap="tight">
      <ShareProse>{`Off now: ${seatingNames(off)}. ${seatingReasons(off)}`}</ShareProse>
      <Row gap="field" align="center" wrap={true}>
        <Button type="button" variant="outline" size="sm" onClick={onFix}>
          {seatingActionLabel(off)}
        </Button>
      </Row>
    </Stack>
  );
}
