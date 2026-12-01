// The agent bridge (`__orb`) the client's dev build installs, as a spec reads it: presence, the query cache,
// and the console-error ring. A spec drives the product and asks these questions mid-flow; the machinery lives
// here (support doctrine) so no spec inlines a `page.evaluate` cast of the bridge handle. The handle's global
// type is the contract's `declare global` (packages/client/src/lib/agent-bridge-contract.ts), so the read below
// narrows it like any other optional and never fabricates a shape.
import type { Page } from "@playwright/test";
import type { OrbDebugHandle } from "#client/lib/agent-bridge-contract.ts";
import type { OrbBuddyTraceResult } from "#client/lib/agent-bridge-handles.ts";

/** One read of the bridge's cheap answers: the cache size and every recorded console-error text. */
export interface BridgeRead {
  readonly errorsCap: number;
  readonly queryCount: number;
  readonly snapQueriesTotal: number;
  readonly errorTexts: readonly string[];
}

/** Whether the document the page drives carries the dev-only bridge. The shipped bundle never does. */
export function bridgePresent(page: Page): Promise<boolean> {
  return page.evaluate(() => globalThis.__orb !== undefined);
}

/** Raise a console error from INSIDE the page, so a spec can prove the ring records what the app raises now. */
export function raiseConsoleError(page: Page, text: string): Promise<void> {
  return page.evaluate((message) => console.error(message), text);
}

/** One build's trace through the bridge's production `buddy.trace` door: its loop steps, the workbench commands they
 *  ran, every refusal, and each step's provider request and reply. A build id the contract cannot parse, a caller
 *  without the owner role, or an unknown build answers `{ok:false, reason}` — the bridge never throws for a refusal. */
export function readBuddyTrace(page: Page, workloadId: string): Promise<OrbBuddyTraceResult> {
  return page.evaluate(async (id) => {
    const orb: OrbDebugHandle | undefined = globalThis.__orb;
    if (orb === undefined) {
      throw new Error("The page carries no __orb bridge; check bridgePresent() before reading it");
    }
    return await orb.buddy(id);
  }, workloadId);
}

/** Read the bridge's query cache, snapshot and console-error ring. Only a dev build answers; see {@link bridgePresent}. */
export function readBridge(page: Page): Promise<BridgeRead> {
  return page.evaluate(() => {
    const orb: OrbDebugHandle | undefined = globalThis.__orb;
    if (orb === undefined) {
      throw new Error("The page carries no __orb bridge; check bridgePresent() before reading it");
    }
    const errors = orb.consoleErrors();
    return {
      errorsCap: errors.cap,
      queryCount: orb.queries().length,
      snapQueriesTotal: orb.snap().queries.total,
      errorTexts: errors.records.map((record) => record.text),
    };
  });
}
