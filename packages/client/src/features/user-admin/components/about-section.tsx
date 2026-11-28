// The About group's two section bodies (Settings → This install): what this box IS, which every member can read,
// and the admin's one button that asks GitHub whether it is still current.
//
// THE VERSION LINE IS THE PRODUCT HERE. Everything else on this section serves it: it is the string a bug
// report quotes, so it is selectable, copyable in one click, and spelled exactly the way the issue form asks
// for it: `v0.1.0` for a stable release, `0.1.0-dev+f4cdde34be59` for a main build. The commit is SHORT (12)
// because that is what someone pastes into `git show`; the full sha rides the copy, never the eye.
//
// THE UPDATE CHECK IS MANUAL, AND THAT IS THE FEATURE. `enabled: false` + an explicit `refetch()` is the
// whole mechanism: no mount-time fetch, no poll, no timer, no persisted verdict. The box talks to GitHub
// when — and only when — a person presses the button, which is the difference between a convenience and a
// phone-home.
//
// AN UNREACHABLE CHECK NEVER READS AS "you are current". The `unknown` arm renders its own reason, because
// the failure mode that matters is someone glancing at a green line and concluding they are up to date on a
// box that could not reach the network at all.

import type { UpdateCheck, Upstream, VersionIdentity } from "@orb/kit/version-identity";
import { formatVersionIdentity } from "@orb/kit/version-identity";
import { Badge } from "@orb/ui/badge";
import { Button } from "@orb/ui/button";
import { CopyButton } from "@orb/ui/copy-button";
import { Row, Section, Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import { useQuery } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { QueryBoundary } from "#components";
import { QueryErrorState, SkeletonRows, useSuspenseQuery, useTRPC } from "#data";
import { surfaceDeferredFailure, testId, timeLib } from "#lib";
import { ABOUT_SUBCATEGORY, ABOUT_UPDATES_SUBCATEGORY } from "../lib/about-nav.ts";
import { upstreamHeadLabel } from "../lib/user-admin-names.ts";

/** The version section's own suspense/error boundary — it reads for itself, so it recovers for itself. */
export function AboutSection({ anchorId }: { readonly anchorId: string }): ReactElement {
  return (
    <QueryBoundary
      resetKeys={[]}
      fallback={<SkeletonRows count={2} />}
      renderError={(_error, retry): ReactElement => <QueryErrorState label="this install's version" onRetry={retry} />}
      reserveKey="config.about.version"
    >
      <AboutBody anchorId={anchorId} />
    </QueryBoundary>
  );
}

/** What a report should quote, and what the copy button puts on the clipboard: the human line PLUS the full
 *  sha, because the short form is for reading and the long form is for `git show`. */
function reportLine(version: VersionIdentity): string {
  return version.commit === version.short ? formatVersionIdentity(version) : `${formatVersionIdentity(version)}\ncommit: ${version.commit}`;
}

/** Where the identity came from, in a sentence — the half that explains why `builtAt` is present or absent. */
function provenanceLine(version: VersionIdentity): string {
  return version.builtAt === undefined
    ? "Read from this checkout's git refs at startup."
    : `Stamped into the container image when it was built, ${timeLib.formatDateTime(Date.parse(version.builtAt))}.`;
}

function AboutBody({ anchorId }: { readonly anchorId: string }): ReactElement {
  const trpc = useTRPC();
  const { data: version } = useSuspenseQuery(trpc.settings.getVersion.queryOptions());

  return (
    <Section container={true} divider={true} heading={ABOUT_SUBCATEGORY.label} id={anchorId}>
      <Stack gap="field" data-testid={testId("aboutSection")}>
        {/* A failed copy replaces the version line with the full report (the line plus the full sha), so the
            text shows once and the field gets the row's whole width. */}
        <CopyButton copiedHint="Paste it into the bug report." variant="ghost" text={reportLine(version)} what="version for a bug report">
          {/* `code` — the version line carries a sha; mono is what makes it readable and transcribable by eye
              when someone is reading it off a screen into an issue. */}
          <Text voice="code" data-testid={testId("aboutVersionLine")}>
            {formatVersionIdentity(version)}
          </Text>
        </CopyButton>
        <Text voice="gloss">{provenanceLine(version)}</Text>
      </Stack>
    </Section>
  );
}

/** The admin's manual update check. It needs no version read of its own: the server compares its own frozen
 *  identity against the upstream head. */
export function AboutUpdatesSection({ anchorId }: { readonly anchorId: string }): ReactElement {
  const trpc = useTRPC();
  // MANUAL by construction (see the header): nothing fetches until the button calls `refetch`.
  const update = useQuery({ ...trpc.settings.checkForUpdate.queryOptions(), enabled: false });

  return (
    <Section divider={true} heading={ABOUT_UPDATES_SUBCATEGORY.label} id={anchorId}>
      <Stack gap="field">
        {/* The check and its verdict wrap onto further lines when enlarged text outgrows the column. */}
        <Row align="center" cap="fit" gap="row" wrap={true}>
          <Button
            variant="outline"
            size="sm"
            disabled={update.isFetching}
            onClick={(): void => {
              update.refetch().catch(surfaceDeferredFailure); // the verdict slot below renders the failure
            }}
          >
            {update.isFetching ? "Checking…" : "Check for updates"}
          </Button>
          {update.data === undefined ? null : <UpdateVerdict check={update.data} />}
        </Row>
        {update.error === null ? null : (
          <Text tone="destructive" voice="label">
            Couldn't run the update check. Try again in a moment.
          </Text>
        )}
      </Stack>
    </Section>
  );
}

/** The `up-to-date` sentence: a stable build is on the latest release, a main build on main's newest commit. */
function currentLine(remote: Upstream | null): string {
  return remote?.channel === "stable" ? "This is the latest release." : "This box is on the newest commit on main.";
}

/** The `behind` sentence, naming what is newer and when it landed so the reader can go look at it. */
function behindLine(remote: Upstream | null): string {
  if (remote === null) {
    return "GitHub has a newer build. Pull and rebuild to take it.";
  }
  if (remote.channel === "stable") {
    const published = remote.publishedAt === null ? "" : `, published ${timeLib.formatDate(Date.parse(remote.publishedAt))}`;
    return `Release v${remote.version} is out${published}. Pull it and restart to take it.`;
  }
  const committed = remote.committedAt === null ? "" : `, committed ${timeLib.formatDate(Date.parse(remote.committedAt))}`;
  return `main is on ${remote.short}${committed}. Pull and rebuild to take it.`;
}

/** One verdict, rendered as a badge plus the sentence that makes it actionable. The THREE arms are visibly
 *  different on purpose: `behind` names the newer release or commit and its date. */
function UpdateVerdict({ check }: { readonly check: UpdateCheck }): ReactElement {
  if (check.status === "up-to-date") {
    return (
      <Row align="center" cap="fit" gap="row" wrap={true} data-testid={testId("aboutUpdateVerdict")}>
        <Badge tone="success" variant="solid">
          Up to date
        </Badge>
        <Text voice="gloss">{currentLine(check.remote)}</Text>
      </Row>
    );
  }
  if (check.status === "behind") {
    return (
      <Row align="center" cap="fit" gap="row" wrap={true} data-testid={testId("aboutUpdateVerdict")}>
        <Badge tone="warning" variant="solid">
          Update available
        </Badge>
        <Text voice="gloss">{behindLine(check.remote)}</Text>
      </Row>
    );
  }
  return (
    <Row align="center" cap="fit" gap="row" wrap={true} data-testid={testId("aboutUpdateVerdict")}>
      <Badge>Couldn't check</Badge>
      <Text voice="gloss">{check.reason ?? "The upstream head could not be read."}</Text>
      {check.remote === null ? null : <Text voice="gloss">{upstreamHeadLabel(check.remote, timeLib.formatDate)}</Text>}
    </Row>
  );
}
