// The repository's package cake (Core-0 §2) and the layers above it, lowest first. `.dependency-cruiser.ts` generates
// one rule per package and per layer from these tables, and the lint rules read the same rows, so a new package or
// layer joins every checker at once.

/** One band of a cake table: its members, a child path by name or a file by its name with extension. A member that is a
 *  prefix of another band's member (`tests` beside `tests/support`) excludes that member. Members of an `independent`
 *  band are peers that import no other member. */
export interface CakeBand {
  readonly members: readonly string[];
  readonly independent?: boolean;
}

/** Each workspace package and the workspace packages its source may import beside its own (Core-0 §2). */
export const PACKAGE_CAKE = {
  kit: [],
  "plugin-sdk": [],
  contracts: ["kit"],
  db: ["contracts", "kit"],
  inference: ["contracts", "kit"],
  "default-content": ["kit"],
  ui: ["kit"],
  // D266: the toolchain validates a pack through the contracts' own schemas; the release build bundles them.
  "plugin-toolchain": ["contracts"],
  "showcase-plugins": ["contracts", "kit"],
  workbench: ["contracts", "kit", "plugin-toolchain"],
  server: ["contracts", "db", "default-content", "inference", "kit", "showcase-plugins", "workbench"],
  client: ["contracts", "kit", "ui"],
} as const satisfies Readonly<Record<string, readonly string[]>>;

/** A workspace package's directory name under `packages/`. */
export type WorkspacePackage = keyof typeof PACKAGE_CAKE;

/** One workspace dependency a package declares for a reason other than its cake row. A `types` bridge passes a type
 *  import, never a runtime one. Each `readers` file resolves the target's files through module resolution
 *  (`import.meta.resolve` or `createRequire(...).resolve`), which no import edge shows. */
export interface PackageBridge {
  readonly types: boolean;
  readonly readers: readonly string[];
  readonly reason: string;
}

/** The workspace dependencies each package declares beside its cake row, by target package. */
export const PACKAGE_BRIDGES = {
  client: { server: { types: true, readers: [], reason: "the tRPC client types itself from the server root's AppRouter" } },
  "showcase-plugins": {
    "plugin-sdk": {
      types: true,
      readers: ["tooling/src/plugin-author-showcase/index.ts"],
      reason:
        "each guest bundle type-checks against its realm's SDK entry through tsconfig `types`, and the author showcase resolves the SDK through this package's manifest",
    },
  },
  server: {
    "plugin-sdk": {
      types: false,
      readers: ["packages/server/src/entry/compose/buddy-mounts.ts"],
      reason: "the buddy workbench's `/sdk` mount resolves the SDK's declarations and README (D366)",
    },
    db: {
      types: false,
      readers: ["packages/server/src/entry/boot/migrate.ts"],
      reason: "the file migrator resolves the migrations folder shipped inside the db package",
    },
  },
} as const satisfies Partial<Record<WorkspacePackage, Partial<Record<WorkspacePackage, PackageBridge>>>>;

/** The bridges of package `pkg`, by target package. */
export const bridgesOf = (pkg: WorkspacePackage): Readonly<Partial<Record<WorkspacePackage, PackageBridge>>> =>
  (PACKAGE_BRIDGES as Partial<Record<WorkspacePackage, Partial<Record<WorkspacePackage, PackageBridge>>>>)[pkg] ?? {};

/** The packages `pkg` declares only to read their files: no import of them is legal, so an unused-dependency check
 *  cannot credit the declaration. */
export const filesOnlyBridgesOf = (pkg: WorkspacePackage): readonly WorkspacePackage[] =>
  (Object.entries(bridgesOf(pkg)) as [WorkspacePackage, PackageBridge][])
    .filter(([target, bridge]) => !(bridge.types || (PACKAGE_CAKE[pkg] as readonly string[]).includes(target)))
    .map(([target]) => target);

/** Whether source in package `own` may import package `home`: its own, or one its row names. */
export const packageReads = (own: string, home: string): boolean =>
  own === home || (Object.hasOwn(PACKAGE_CAKE, own) && (PACKAGE_CAKE[own as WorkspacePackage] as readonly string[]).includes(home));

/** The repository layers above the packages, lowest first: the packages, tooling, the testkit's own modules, then the
 *  test, script and runner trees. A testkit self-test is a test file, so it sits with the tests. */
export const REPO_LAYERS = [
  { members: ["packages"] },
  { members: ["tooling"] },
  { members: ["tests/support"] },
  { members: ["scripts", "tests", "playwright"] },
] as const satisfies readonly CakeBand[];
