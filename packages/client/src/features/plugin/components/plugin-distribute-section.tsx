// The "Distribute to everyone" section (Settings → Plugins → Distribute) — the admin face of D147 clause (d).
// An admin publishes a bundle and every account gets its OWN copy; the published set is listed here so it can
// be withdrawn again.
//
// A SECTION, NOT A GATE ON THE PANE. The Plugins pane is deliberately ungated (D147: plugins are user-scoped,
// and hiding a person's own installed plugins from them is the failure that ruling exists to prevent), so the
// admin half arrives as a viewer-gated CONTRIBUTION at the same anchor.
//
// THE COPY CARRIES THE ONE THING AN ADMIN MUST UNDERSTAND BEFORE PRESSING IT: distributing does not turn
// anything on. Every copy lands switched off with nothing allowed, and each person answers the permission ask
// themselves — because enabling RUNS the plugin's code as whoever enabled it, so it can never be done on
// someone's behalf. Without that sentence the button reads like "install this for everyone", which is a
// promise the system deliberately does not keep.
//
// The pick→read→confirm shape mirrors `plugin-install-card` (same client-side manifest read, same reason: no
// server verb projects a declared capability list from un-installed bytes). It shows the permissions the
// bundle asks for at the confirm step — an admin choosing what to push to every account should see what they
// are pushing, even though they are not the one granting it.

import type { PluginFanoutSkip } from "@orb/contracts/plugin";
import { PLUGIN_BUNDLE_MAX_BYTES, PLUGIN_FANOUT_SKIP_REASONS } from "@orb/contracts/plugin";
import { Button } from "@orb/ui/button";
import { FileDropzone } from "@orb/ui/file-dropzone";
import { Row, Section, Stack } from "@orb/ui/layout";
import { ListRow } from "@orb/ui/list-row";
import { Separator } from "@orb/ui/separator";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { useState } from "react";
import { DestructiveAction, MutedLine, QueryBoundary } from "#components";
import { QueryErrorState, SkeletonRows, useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { DIALOG_VERBS, notify, rethrowUnlessTrpcFailure, stampWhen, timeLib } from "#lib";
import type { PluginBundlePreview } from "../lib/plugin-bundle.ts";
import { PluginBundlePreviewError, readPluginBundle, toBundleBase64 } from "../lib/plugin-bundle.ts";
import { PLUGIN_DISTRIBUTE_ACTION_NAME, pluginPublishedLine } from "../lib/plugin-copy.ts";
import { PLUGIN_DISTRIBUTE_SUBCATEGORY } from "../lib/plugin-distribute-nav.ts";
import { useDistributePlugin, useWithdrawPlugin } from "../lib/plugin-mutations.ts";
import { PluginGrantList } from "./plugin-grant-list.tsx";

/** The pick→confirm→publish state, mirroring the install card's. */
type PublishState =
  | { readonly step: "pick" }
  | { readonly step: "reading" }
  | { readonly step: "confirm"; readonly preview: PluginBundlePreview }
  | { readonly step: "rejected"; readonly message: string };

/** The section body — mounted at the Plugins pane's sections anchor, admin-gated by its contribution def. */
export function PluginDistributeSection({ anchorId }: { readonly anchorId: string }): ReactElement {
  return (
    // RESERVED (#1098) — a config section that settles into the published-plugin list; it sits above the
    // rest of the Plugins pane, so its read landing moved every section below it.
    <QueryBoundary
      resetKeys={[]}
      fallback={<SkeletonRows count={3} />}
      renderError={(_error, retry): ReactElement => <QueryErrorState label="the distribution list: it's available to administrators only" onRetry={retry} />}
      reserveKey="config.plugins.distribute"
    >
      <PluginDistributeBody anchorId={anchorId} />
    </QueryBoundary>
  );
}

// What an admin is told about the accounts a fan-out passed over, per reason, so a new reason fails `tsc` here.
const SKIP_LEAD: Readonly<Record<PluginFanoutSkip["reason"], string>> = {
  "already-installed": "Left alone (they already had their own copy)",
  "version-diverged": "Kept (they had updated it themselves)",
};

function skippedSentence(skipped: readonly PluginFanoutSkip[]): string {
  return PLUGIN_FANOUT_SKIP_REASONS.flatMap((reason) => {
    const handles = skipped.filter((skip) => skip.reason === reason).map((skip) => skip.userHandle);
    return handles.length === 0 ? [] : [` ${SKIP_LEAD[reason]}: ${handles.join(", ")}.`];
  }).join("");
}

/** One sentence for the fan-out's outcome: who got it, and who was passed over and WHY. A bare count would
 *  hide the fact an admin actually needs — that somebody's own copy of this plugin was left alone. */
function fanoutSentence(result: { readonly applied: number; readonly skipped: readonly PluginFanoutSkip[] }, name: string): string {
  const served = `${name} is now on ${result.applied} account${result.applied === 1 ? "" : "s"}, switched off until each person allows it.`;
  return `${served}${skippedSentence(result.skipped)}`;
}

function withdrawSentence(result: { readonly applied: number; readonly skipped: readonly PluginFanoutSkip[] }, name: string): string {
  const removed = `${name} was removed from ${result.applied} account${result.applied === 1 ? "" : "s"} and is no longer given to new ones.`;
  return `${removed}${skippedSentence(result.skipped)}`;
}

function PluginDistributeBody({ anchorId }: { readonly anchorId: string }): ReactElement {
  const trpc = useTRPC();
  const { data: published } = useSuspenseQuery(trpc.plugin.listDistributed.queryOptions());
  const invalidation = useInvalidation();
  const distribute = useDistributePlugin({ trpc, invalidation });
  const withdraw = useWithdrawPlugin({ trpc, invalidation, failureShownInline: "the withdraw confirm's alert line" });
  const [state, setState] = useState<PublishState>({ step: "pick" });

  const onFile = (file: File): void => {
    setState({ step: "reading" });
    readPluginBundle(file).then(
      (preview) => {
        setState({ step: "confirm", preview });
      },
      (error: unknown) => {
        setState({
          step: "rejected",
          message: error instanceof PluginBundlePreviewError ? error.message : "That file couldn't be read as a plugin bundle.",
        });
      },
    );
  };

  const onDistribute = (): void => {
    if (state.step !== "confirm") {
      return;
    }
    const { name } = state.preview.manifest;
    // useDistributePlugin (lib/plugin-mutations.ts) carries
    // errorToast serverReason("Couldn't distribute that plugin."), which always returns a message. Ends if it drops its errorToast.
    distribute.mutateAsync({ bundleBase64: toBundleBase64(state.preview.bytes) }).then((result) => {
      notify.success(fanoutSentence(result, name));
      setState({ step: "pick" });
    }, rethrowUnlessTrpcFailure);
  };

  return (
    <Section container={true} divider={true} heading={PLUGIN_DISTRIBUTE_SUBCATEGORY.label} id={anchorId}>
      <Stack gap="row">
        <Text cap="prose" prose={true} voice="gloss">
          Give a plugin to everyone on this server. Each account gets its own copy (switched off, allowed nothing) and the people who use it decide what it may
          do. Turning a plugin on runs its code as that person, so nobody can do that step for them.
        </Text>

        <FileDropzone
          accept=".zip"
          aria-label="Choose a plugin bundle to distribute"
          disabled={state.step === "reading" || distribute.isPending}
          hint="A .zip holding manifest.json and main.js"
          instructions={state.step === "confirm" ? `${state.preview.manifest.name}: check what it asks for below` : "Drop a plugin bundle"}
          loading={state.step === "reading"}
          maxSizeBytes={PLUGIN_BUNDLE_MAX_BYTES}
          onFilesSelected={({ accepted }): void => {
            const [file] = accepted;
            if (file !== undefined) {
              onFile(file);
            }
          }}
          success={state.step === "confirm"}
        />

        {state.step === "rejected" ? (
          <Text tone="destructive" role="alert">
            {state.message}
          </Text>
        ) : null}

        {state.step === "confirm" ? (
          <Stack gap="block">
            <Separator />
            <Text voice="promoted">
              {state.preview.manifest.name} {state.preview.manifest.version}
            </Text>
            <Text cap="prose" prose={true} voice="gloss">
              {state.preview.manifest.description}
            </Text>
            <Text voice="label">What it will ask each person for</Text>
            {/* The SAME read-only disclosure the install card and the plugin row use — one home for
                "what a capability means", so a distribute screen can never describe a permission differently
                from the screen where somebody actually allows it. `granted={[]}` is not a placeholder: it is
                literally what every distributed copy lands with, so each row correctly reads as not allowed. */}
            <PluginGrantList
              capabilitiesLabel="What it will ask each person for"
              declared={state.preview.manifest.capabilities}
              granted={[]}
              matchAutomationEvents={state.preview.manifest.matchAutomationEvents === true}
              netHosts={state.preview.manifest.netHosts ?? []}
              providers={state.preview.manifest.providers ?? []}
            />
            <Row wrap={true} gap="field" justify="start">
              <Button loading={distribute.isPending} onClick={onDistribute}>
                {PLUGIN_DISTRIBUTE_ACTION_NAME}
              </Button>
              <Button
                variant="ghost"
                onClick={(): void => {
                  setState({ step: "pick" });
                }}
              >
                {DIALOG_VERBS.cancel}
              </Button>
            </Row>
          </Stack>
        ) : null}

        <Separator />
        <Text voice="label">Published to every account</Text>
        {published.length === 0 ? (
          <MutedLine>Nothing is being given out. Anything you distribute here also lands for people who sign up later.</MutedLine>
        ) : (
          <Stack gap="field">
            {published.map((row) => (
              <ListRow
                key={row.slug}
                title={row.name}
                subtitle={`${row.slug} · ${row.version} · ${pluginPublishedLine(row.distributedBy, stampWhen(timeLib, row.distributedAt))}`}
                actions={
                  <DestructiveAction
                    confirm={{
                      confirmLabel: "Stop giving it out",
                      description: `This removes ${row.name} ${row.version} from every account that still has the distributed version and stops adding it to new accounts. Copies people updated themselves stay installed.`,
                      title: `Stop giving out "${row.name}" to every account?`,
                    }}
                    onConfirm={(): Promise<void> =>
                      withdraw.mutateAsync({ slug: row.slug }).then((result): void => {
                        notify.success(withdrawSentence(result, row.name));
                      })
                    }
                    trigger={
                      <Button variant="outline" size="sm">
                        Stop giving it out
                      </Button>
                    }
                  />
                }
              />
            ))}
          </Stack>
        )}
      </Stack>
    </Section>
  );
}
