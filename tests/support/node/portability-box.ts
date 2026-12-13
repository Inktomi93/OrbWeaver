// A local box whose loopback requests act as its owner, and the library export and bundle restore it drives over the
// product's own HTTP routes and workload runner, so a portability case sets up and restores through the real door.
import { AUTH_FALLBACK_KEY, AUTH_MODE_KEY, CSRF_HEADER, ownFunderOf } from "@orb/contracts/identity";
import { importStartedSchema } from "@orb/contracts/import";
import { CUSTOM_OPENAI_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import type { PortableBackupFormat, PortableExportReport, PortableKind } from "@orb/contracts/portability";
import {
  PORTABILITY_ROUTES,
  PORTABLE_BACKUP_FORMAT_FILE,
  PORTABLE_EXPORT_REPORT_FILE,
  portableBackupFormatSchema,
  portableExportReportSchema,
} from "@orb/contracts/portability";
import type { LogLevel } from "@orb/contracts/settings";
import type { BundleImportWorkloadResult } from "@orb/contracts/workloads";
import { HTTP_STATUS } from "@orb/kit/http-status";
import type { AssetId, ModelId, WorkloadId } from "@orb/kit/ids";
import { extractZip } from "@orb/server/infra/storage/zip";
import type { SeededIds } from "../iso/ids.ts";
import { CORPUS_EMBEDDING_VECTOR, CORPUS_PROVIDER_ENDPOINT, createCorpusProviderExecution } from "./corpus-provider.ts";
import type { ServerTestHarness } from "./server.ts";
import { createServerHarness } from "./server.ts";

/** Any signed-in request runs the first-login seed; this one reads nothing else. */
export const SIGNED_IN_ROUTE = "/api/trpc/sessions.me";

/** How long a case lets an admitted import or sweep workload run before it is aborted. */
export const WORKLOAD_DEADLINE_MS = 60_000;

const LOOPBACK = "127.0.0.1";

export interface SignedInBoxOptions {
  readonly ids?: SeededIds;
  readonly providerFetch?: typeof fetch;
  /** The key the box seals provider credentials with; a box without one refuses to store a credential. */
  readonly secretBoxKey?: Buffer;
  /** The root logger's level, for a case that reads what the box logged; the harness default logs nothing. */
  readonly logLevel?: LogLevel;
}

/** A local-auth box with no background jobs, after its owner's first-login seed has settled. */
export async function signedInBox(options: SignedInBoxOptions = {}): Promise<ServerTestHarness> {
  await using construction = new AsyncDisposableStack();
  const root = construction.use(
    await createServerHarness({
      physicalPeer: () => LOOPBACK,
      startJobs: false,
      env: { [AUTH_MODE_KEY]: "local", [AUTH_FALLBACK_KEY]: "owner" },
      ...(options.ids === undefined ? {} : { ids: options.ids }),
      ...(options.providerFetch === undefined ? {} : { providerFetch: options.providerFetch }),
      ...(options.secretBoxKey === undefined ? {} : { secretBoxKey: options.secretBoxKey }),
      ...(options.logLevel === undefined ? {} : { logLevel: options.logLevel }),
    }),
  );
  const response = await root.http.request(SIGNED_IN_ROUTE, { headers: { [CSRF_HEADER]: "1" } });
  if (response.status !== HTTP_STATUS.ok) {
    throw new Error(`the first signed-in request answered ${response.status}`);
  }
  await root.settleBackground();
  construction.move();
  return root;
}

/** The library export of the owner's `kinds`, or of every kind when none is named. */
export async function exportLibrary(root: ServerTestHarness, kinds?: readonly PortableKind[]): Promise<Uint8Array> {
  const response = await root.http.request(
    kinds === undefined ? PORTABILITY_ROUTES.exportLibrary : `${PORTABILITY_ROUTES.exportLibrary}?kinds=${kinds.join(",")}`,
  );
  if (response.status !== HTTP_STATUS.ok) {
    throw new Error(`the library export answered ${response.status}`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

/** A library export read back through the production extractor: each data file's bytes by archive path, the
 *  export's own report, or null when it wrote none, and its format file, or null when it wrote none. */
export interface LibraryExport {
  readonly files: ReadonlyMap<string, Uint8Array>;
  readonly report: PortableExportReport | null;
  readonly format: PortableBackupFormat | null;
}

/** The library export of the owner's `kinds`, unpacked. */
export async function readLibraryExport(root: ServerTestHarness, kinds?: readonly PortableKind[]): Promise<LibraryExport> {
  const staged = await extractZip(await exportLibrary(root, kinds));
  try {
    const files = new Map<string, Uint8Array>();
    let report: PortableExportReport | null = null;
    let format: PortableBackupFormat | null = null;
    for (const entry of staged.entries) {
      const bytes = await entry.read();
      if (entry.path === PORTABLE_EXPORT_REPORT_FILE) {
        report = portableExportReportSchema.parse(JSON.parse(new TextDecoder().decode(bytes)));
      } else if (entry.path === PORTABLE_BACKUP_FORMAT_FILE) {
        format = portableBackupFormatSchema.parse(JSON.parse(new TextDecoder().decode(bytes)));
      } else {
        files.set(entry.path, bytes);
      }
    }
    return { files, report, format };
  } finally {
    await staged.dispose();
  }
}

/** A finished restore as its workload row stores it: the status, the stored failure, and the result when it has one. */
export interface BundleRestoreRun {
  readonly status: string;
  readonly error: string | null;
  readonly result: BundleImportWorkloadResult | null;
}

/** Upload the bundle through the bundle route and run its import workload to the end. */
export async function restoreBundleRun(root: ServerTestHarness, bundle: Uint8Array): Promise<BundleRestoreRun> {
  const response = await root.http.request(PORTABILITY_ROUTES.importBundle, { method: "POST", headers: { [CSRF_HEADER]: "1" }, body: Uint8Array.from(bundle) });
  if (response.status !== HTTP_STATUS.accepted) {
    throw new Error(`the bundle upload answered ${response.status}`);
  }
  const id: WorkloadId = importStartedSchema.parse(await response.json()).workloadId;
  const run = root.runAdmittedWorkload;
  if (run === undefined) {
    throw new Error("the harness owns workload execution only with startJobs: false");
  }
  await run(id, AbortSignal.timeout(WORKLOAD_DEADLINE_MS));
  const row = await root.services.workloads.get({ caller: await root.requestPrincipalFor(root.ownerId), id });
  if (row.kind !== "import-bundle" || row.poison) {
    throw new Error("the bundle upload left no typed import-bundle workload");
  }
  return { status: row.status, error: row.error, result: row.result };
}

/** Upload the bundle and run its import workload to the end; the workload's own status and its whole tally. */
export async function restoreBundleTally(
  root: ServerTestHarness,
  bundle: Uint8Array,
): Promise<{ readonly status: string } & Partial<Pick<BundleImportWorkloadResult, "imported" | "inLibrary" | "skipped" | "failed">>> {
  const { status, result } = await restoreBundleRun(root, bundle);
  return result === null ? { status } : { status, imported: result.imported, inLibrary: result.inLibrary, skipped: result.skipped, failed: result.failed };
}

/** Upload the bundle and run its import workload to the end; the workload's own status and its skip and failure tallies. */
export async function restoreBundle(
  root: ServerTestHarness,
  bundle: Uint8Array,
): Promise<{ readonly status: string; readonly skipped: number | undefined; readonly failed: number | undefined }> {
  const { status, skipped, failed } = await restoreBundleTally(root, bundle);
  return { status, skipped, failed };
}

/** A scripted provider that answers only an image generation of `model`, with the pictures a case pushes in order. */
export function imageProvider(model: ModelId, pictures: Uint8Array[]): typeof fetch {
  return createCorpusProviderExecution({
    modelIds: [model],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: new Map(),
    images: pictures,
  }).execute;
}

/** Generate one picture of `model` through the owner's own image binding, so the box holds native imagery history; the
 *  box's provider must answer it, as {@link imageProvider} does. */
export async function generateOwnerPicture(root: ServerTestHarness, model: ModelId): Promise<AssetId> {
  const owner = await root.requestPrincipalFor(root.ownerId);
  await root.services.settings.updateAppSettings({ principal: owner, partial: { privateEndpointAllowlist: [new URL(CORPUS_PROVIDER_ENDPOINT).hostname] } });
  const connection = await root.services.connection.create({
    principal: owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { context: { window: 32_000 }, output: { modalities: ["text", "image"] } },
      server: { detectServer: false },
      routes: [
        { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { images: "images-api" } },
        { route: { wire: WIRE.openaiCompat, api: null, path: null }, features: { images: "images-api" } },
      ],
    },
  });
  await root.services.connection.setBinding({ principal: owner, task: "generateImage", connectionId: connection.id });
  const picture = await root.services.imagery.generatePicture({
    automationDepth: 0,
    signal: new AbortController().signal,
    caller: owner,
    mode: "free",
    prompt: "A keeper at the ledger.",
    n: 1,
    funder: ownFunderOf(owner),
  });
  const [image] = picture.images;
  if (image === undefined) {
    throw new Error("the image generation returned no picture");
  }
  return image.assetId;
}
