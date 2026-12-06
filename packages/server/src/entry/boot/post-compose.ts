// Boot's post-compose account steps, in the order the lifecycle runs them. Every root that stands for a booted box (the
// process, the test harness) calls this one function once compose exists, so a step added here runs in both.
// The owner-independent content seeds before it (the default preset, the themes) stay in the lifecycle: a test root
// starts with no seeded content, and a case that needs it runs those seeds itself.

import type { Logger } from "#foundation/observability";
import type { ComposedBootRoot } from "./seed-local-light.ts";
import { seedBootAccounts } from "./seed-local-light.ts";

/** What the post-compose steps read from the composed root. */
interface PostComposeBootRoot extends ComposedBootRoot {
  readonly detachStaleSpaceReindex: () => void;
  readonly services: { readonly buddy: { readonly sweepOrphans: () => Promise<number> } };
}

export async function runPostComposeBoot(
  input: Omit<Parameters<typeof seedBootAccounts>[0], "composed"> & { readonly logger: Logger; readonly composed: PostComposeBootRoot },
): Promise<void> {
  const { composed, logger } = input;
  await seedBootAccounts(input);
  // An owner whose stored generation no longer matches their binding (a release moved generation identity), or
  // whose rebuild died before promotion, has no user action to raise the re-index trigger, so boot raises it.
  // Idempotent: a rebuilt, promoted owner matches.
  composed.detachStaleSpaceReindex();
  // No foreign key reaches the buddy database, so a user or buddy removed while a purge never ran leaves workspace
  // rows behind; boot removes them before any buddy verb can read one.
  const buddyOrphans = await composed.services.buddy.sweepOrphans();
  if (buddyOrphans > 0) {
    logger.info({ buddyOrphans }, "boot: purged buddy workspace rows whose user or agent principal is gone");
  }
}
