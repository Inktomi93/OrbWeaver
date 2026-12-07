// What the resolver reads through each catalog reader (`catalogReaderOf`), one row per reader. Every step that differs
// by reader reads a field or a hook here, or its own table keyed by the same union (the advertised tier in
// `fact-fold.ts`, the warm in `fact-warm.ts`, the mirror in `fact-readers.ts`), so a new reader fails `tsc` at each.

import type { CatalogReader, ModelCatalogEntry, ModelKind } from "@orb/contracts/inference";
import type { ModelId } from "@orb/kit/ids";
import { googleModelId } from "../backends/google/model.ts";
import type { Mirror } from "../contract/catalog.ts";
import type { ResolverContext } from "../contract/task-resolution.ts";

export interface ReaderFacts {
  /** The endpoint mirror holds this reader's list. */
  readonly listsEndpointMirror: boolean;
  /** The endpoint list states a model's kind (native discovery: Google's method list, a local server's model-info API). */
  readonly kindFromList: boolean;
  /** The list decides which tasks the row serves, so it is warmed before any fact is read, and never again after. */
  readonly warmsBeforeFacts: boolean;
  /** The row may detect the server behind its URL: only a server that publishes an OpenAI-shaped list. */
  readonly detects: boolean;
  /** The list is the Claude runtime's own, held per owner and key, whose rows name the id a turn sends. */
  readonly daemonCatalog: boolean;
  /** The id this reader's list names a model by. */
  readonly listedId: (model: ModelId) => string;
  /** The router's own catalog, which states a model's kind, alias, price and retirement in place of an endpoint list;
   *  absent where the endpoint mirror states them. */
  readonly router?: ((ctx: Pick<ResolverContext, "openRouterCatalog">) => Mirror<ModelCatalogEntry[], ModelKind>) | undefined;
}

const SAME_ID = (model: ModelId): string => model;

const NO_LIST: Omit<ReaderFacts, "listedId"> = {
  listsEndpointMirror: false,
  kindFromList: false,
  warmsBeforeFacts: false,
  detects: false,
  daemonCatalog: false,
};

export const READER_FACTS: Readonly<Record<CatalogReader, ReaderFacts>> = {
  openrouter: { ...NO_LIST, listedId: SAME_ID, router: (ctx) => ctx.openRouterCatalog },
  "agent-sdk": { ...NO_LIST, daemonCatalog: true, listedId: SAME_ID },
  google: { ...NO_LIST, listsEndpointMirror: true, kindFromList: true, warmsBeforeFacts: true, listedId: googleModelId },
  "openai-models": { ...NO_LIST, listsEndpointMirror: true, kindFromList: true, detects: true, listedId: SAME_ID },
  // The Anthropic list states no kind.
  anthropic: { ...NO_LIST, listsEndpointMirror: true, listedId: SAME_ID },
  none: { ...NO_LIST, listedId: SAME_ID },
};

/** The router catalog's row for `model`, or `undefined` where this reader has no router catalog or it lists no such row. */
export function routerRowOf(facts: ReaderFacts, ctx: Pick<ResolverContext, "openRouterCatalog">, model: string): ModelCatalogEntry | undefined {
  return facts
    .router?.(ctx)
    .get()
    ?.find((entry) => entry.id === model);
}
