import type {
  Capability,
  CapabilityFacts,
  ChatApi,
  EmbeddingCapability,
  FactSource,
  GenerationCapability,
  GenerationRead,
  LeafRef,
  RerankCapability,
  ResolvedRouteFeatures,
} from "@orb/contracts/inference";
import {
  capabilityFactsSchema,
  capabilitySchema,
  EMBEDDING_FLOOR,
  embeddingCapabilitySchema,
  FACT_SPECS,
  foldRouteFeatures,
  GENERATION_FLOOR,
  generationCapabilitySchema,
  generationLeavesOf,
  leavesUnder,
  RERANK_FLOOR,
  rerankCapabilitySchema,
  SOURCE_ROLES,
} from "@orb/contracts/inference";

/** Builds a generation descriptor from the canonical fail-closed floor. */
export function makeGenerationCapability(overrides: Partial<GenerationCapability> = {}): GenerationCapability {
  return generationCapabilitySchema.parse({ ...GENERATION_FLOOR, ...overrides });
}

/** Builds an embedding descriptor from the canonical kind floor. */
export function makeEmbeddingCapability(overrides: Partial<EmbeddingCapability> = {}): EmbeddingCapability {
  return embeddingCapabilitySchema.parse({ ...EMBEDDING_FLOOR, ...overrides });
}

/** Builds a rerank descriptor from the canonical unmeasured floor. */
export function makeRerankCapability(overrides: Partial<RerankCapability> = {}): RerankCapability {
  return rerankCapabilitySchema.parse({ ...RERANK_FLOOR, ...overrides });
}

/** Wraps the existing generation builder in the owner-validated capability envelope. */
export function makeCapability(generation: GenerationCapability = makeGenerationCapability()): Capability {
  return capabilitySchema.parse({ kind: "generation", generation });
}

/** A leaf a facts fixture names: its keys, and the member of a closed set. */
interface FactPick {
  readonly keys: readonly string[];
  readonly member?: string;
}

export interface MakeFactsOptions {
  /** The source that states every leaf the fixture does not name as a guess or a derivation. */
  readonly source?: FactSource;
  /** Leaves that read as the kind floor's guess. */
  readonly estimated?: readonly FactPick[];
  /** Leaves a derivation stage computed, with the source that derived them. */
  readonly derived?: readonly (FactPick & { readonly by: FactSource })[];
}

function picks(list: readonly FactPick[] | undefined, keys: readonly string[], member: string | undefined): boolean {
  return (list ?? []).some((pick) => pick.keys.length === keys.length && pick.keys.every((key, at) => key === keys[at]) && pick.member === member);
}

function blockOf(capability: Capability): object {
  if (capability.kind === "generation") {
    return capability.generation;
  }
  return capability.kind === "embedding" ? capability.embedding : capability.rerank;
}

function valueIn(root: unknown, keys: readonly string[]): unknown {
  let node = root;
  for (const key of keys) {
    node = typeof node === "object" && node !== null && Object.hasOwn(node, key) ? Object.entries(node).find(([name]) => name === key)?.[1] : undefined;
  }
  return node;
}

/** How one leaf stands in a fixture: whether the capability holds it, and which source decided it as what. */
interface LeafStanding {
  readonly held: boolean;
  readonly by: FactSource;
  readonly guessed: boolean;
}

function standingOf(leaf: { readonly keys: readonly string[]; readonly member: string | undefined }, value: unknown, options: MakeFactsOptions): LeafStanding {
  const { keys, member } = leaf;
  const held = member === undefined ? value !== undefined : Array.isArray(value) && value.includes(member);
  const derived = options.derived?.find((pick) => picks([pick], keys, member));
  if (derived !== undefined) {
    return { held, by: derived.by, guessed: false };
  }
  const guessed = picks(options.estimated, keys, member);
  return { held, by: guessed ? "kind-floor" : (options.source ?? "advertised"), guessed };
}

function outcomeOf(standing: LeafStanding): "stated" | "estimated" | "absent" {
  if (!standing.held) {
    return "absent";
  }
  return standing.guessed ? "estimated" : "stated";
}

/**
 * The wire facts a fixture states beside `capability`: every leaf one `source` stated, except the leaves it names as the
 * kind floor's guesses (`estimated`) or as a derivation's (`derived`). The fixture names its guesses rather than
 * inferring them from the floor's values: only the fold knows which tier stated a leaf, and this world cannot run it
 * (`packages/inference/src/capability/record.ts` imports `node:util`). A case that needs the fold's own answer reads
 * it from the resolver in the node world. Parsed through the production wire schema, so a fixture cannot carry a fact
 * the wire refuses.
 */
export function makeCapabilityFacts(capability: Capability, options: MakeFactsOptions = {}): CapabilityFacts {
  const block = blockOf(capability);
  const leaves = leavesUnder(FACT_SPECS[capability.kind]).map((leaf: LeafRef) => {
    const { keys } = leaf.spec;
    const member = "member" in leaf ? leaf.member : undefined;
    const value = valueIn(block, keys);
    const standing = standingOf({ keys, member }, value, options);
    const stands = standing.held ? "stated" : "absent";
    const attempt = { source: standing.by, role: SOURCE_ROLES[standing.by], step: 0, outcome: outcomeOf(standing), won: standing.held };
    return member === undefined
      ? { keys, outcome: stands, ...(standing.held ? { value } : {}), attempts: [{ ...attempt, ...(standing.held ? { value } : {}) }] }
      : { keys, member, outcome: stands, attempts: [attempt] };
  });
  return capabilityFactsSchema.parse({ kind: capability.kind, leaves });
}

/** A generation capability beside its facts, as the per-turn readers take it. */
export function makeGenerationRead(generation: GenerationCapability = makeGenerationCapability(), options: MakeFactsOptions = {}): GenerationRead {
  return { generation, leaves: generationLeavesOf(makeCapabilityFacts(makeCapability(generation), options)) };
}

/** The output facts of `api`'s protocol-default route, folded as the resolver folds a row that states none: the route a
 *  turn sizes its cap against when nothing on it changes how a reasoning budget and the cap combine. */
export function makeOutputRoute(api: ChatApi = "chat-completions"): {
  readonly features: Pick<ResolvedRouteFeatures, "thinkingBudgetAddsToCap" | "outputCapRequired" | "verbosityField">;
} {
  return { features: foldRouteFeatures(api) };
}
