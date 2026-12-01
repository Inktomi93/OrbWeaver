// The wire view: how a person reads ONE provider request — the prompt text it sent, the transcript rows with their
// roles, the tool definitions it offered and the knobs it ran under.
//
// TWO SOURCES, ONE RENDERER. A stored variant snapshot records the prompt as two halves plus the injections the turn
// spliced into history, never a message array (raw provider envelopes are not stored). A live capture is the literal
// provider body, so its rows and tools come from the provider's own vocabulary. Each source adapts to {@link WireView}
// — the capture through `wireViewOfCapture` (`packages/client/src/components/wire-view-capture.ts`) — and only
// {@link WireViewer} draws it: a second component that mapped a messages array would drift from this one, and a build
// inspector showing the same shape differently is a second vocabulary for one fact.

import { Section, Stack } from "@orb/ui/layout";
import type { LogLine } from "@orb/ui/log-viewer";
import { LogViewer } from "@orb/ui/log-viewer";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { MutedLine } from "./muted-line.tsx";
import { WIRE_SEND_SETTINGS_HEADING, WIRE_SEND_SETTINGS_WHAT, WIRE_TOOLS_HEADING, WIRE_TOOLS_WHAT } from "./wire-view-names.ts";

/** One labelled mono-text slab that is not a transcript row: a prompt half, or a wire's top-level system field. */
export interface WireSlab {
  readonly heading: string;
  /** What the slab holds and what its absence would mean. Omitted when the bytes speak for themselves. */
  readonly gloss?: string | undefined;
  readonly text: string;
}

/** One transcript row: a captured message, or an injection a stored prompt spliced into history. */
export interface WireMessage {
  readonly role: string;
  /** Who the row came from, in the source's own words (`world info (top)`, ...); a captured body carries none. */
  readonly label?: string | undefined;
  /** How many messages above the newest turn a spliced injection sits; a captured body carries none. */
  readonly depth?: number | undefined;
  readonly content: string;
}

/** The transcript rows and the one heading they render under; `null` when the source recorded none. */
export interface WireMessages {
  readonly heading: string;
  /** Names the rows' copy control and region, so two logs on one surface name their own. */
  readonly what: string;
  readonly rows: readonly WireMessage[];
}

/** One tool definition the request offered, as the provider body carried it. */
export interface WireTool {
  readonly name: string;
  /** OpenAI-compatible `parameters` or Anthropic `input_schema`; the renderer pretty-prints it. */
  readonly schema: unknown;
}

/** The request's remaining knobs, or the honest note a snapshot without them shows. */
export interface WireParams {
  readonly values: Readonly<Record<string, unknown>>;
  /** The line shown when `values` is empty — the source's own words for why it recorded none. */
  readonly empty: string;
}

/** One provider request as a person reads it. Every source adapts to exactly this shape. */
export interface WireView {
  readonly slabs: readonly WireSlab[];
  readonly messages: WireMessages | null;
  readonly tools: readonly WireTool[];
  readonly params: WireParams | null;
}

// An empty half is a real answer ("this half was empty"), not a blank panel.
const linesOf = (text: string): readonly LogLine[] => (text === "" ? ["(empty)"] : text.split("\n"));

/** One labelled mono slab. `LogViewer` carries the copy affordance, so a host lifts the text out without a second
 *  control per section. */
export function WireSlabSection({ slab }: { readonly slab: WireSlab }): ReactElement {
  return (
    <Section heading={<Text voice="kicker">{slab.heading}</Text>}>
      <Stack gap="field">
        {slab.gloss === undefined ? null : (
          <Text data-slot="wire-section-gloss" voice="gloss">
            {slab.gloss}
          </Text>
        )}
        <LogViewer lines={linesOf(slab.text)} maxHeight="scrollMd" what={slab.heading} />
      </Stack>
    </Section>
  );
}

// The bracket every transcript row wears: who it came from, then where a spliced row sits in history.
function messageLine({ role, label, depth, content }: WireMessage): string {
  const seat = depth === undefined ? role : `${role} @ depth ${String(depth)}`;
  const who = [label, seat].filter((part): part is string => part !== undefined).join(" · ");
  return `[${who}] ${content}`;
}

// Each tool is its name over its literal schema, one blank line between tools.
function toolLines(tools: readonly WireTool[]): readonly LogLine[] {
  return tools.flatMap((tool, index) => [
    ...(index === 0 ? [] : [""]),
    tool.name,
    ...(tool.schema === undefined ? ["(no schema carried)"] : JSON.stringify(tool.schema, null, 2).split("\n")),
  ]);
}

/** Draw one {@link WireView}: its slabs, its transcript rows, its tools and its send settings, in that order. */
export function WireViewer({ view }: { readonly view: WireView }): ReactElement {
  return (
    <Stack gap="section">
      {view.slabs.map((slab) => (
        <WireSlabSection key={slab.heading} slab={slab} />
      ))}
      {view.messages === null ? null : (
        <Section heading={<Text voice="kicker">{view.messages.heading}</Text>}>
          <LogViewer lines={view.messages.rows.map(messageLine)} maxHeight="scrollSm" what={view.messages.what} />
        </Section>
      )}
      {view.tools.length === 0 ? null : (
        <Section heading={<Text voice="kicker">{`${WIRE_TOOLS_HEADING} (${String(view.tools.length)})`}</Text>}>
          <LogViewer lines={toolLines(view.tools)} maxHeight="scrollSm" what={WIRE_TOOLS_WHAT} />
        </Section>
      )}
      {view.params === null ? null : (
        <Section heading={<Text voice="kicker">{WIRE_SEND_SETTINGS_HEADING}</Text>}>
          {Object.keys(view.params.values).length === 0 ? (
            <MutedLine>{view.params.empty}</MutedLine>
          ) : (
            <LogViewer lines={JSON.stringify(view.params.values, null, 2).split("\n")} maxHeight="scrollSm" what={WIRE_SEND_SETTINGS_WHAT} />
          )}
        </Section>
      )}
    </Stack>
  );
}
