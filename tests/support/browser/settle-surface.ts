// Product censuses require a rendered subject before DOM stability or any finding collector can establish a verdict.
import { pickKeys } from "@orb/kit/objects";
import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import type { SurfaceAuditErrorSource, SurfaceAuditRequest } from "../node/surface-audit.ts";
import { productNameFindings } from "./accessible-names.ts";
import { densityFindings } from "./density-census.ts";
import { formIdentityFindings } from "./form-identity.ts";
import { typeRampFindings } from "./type-ramp.ts";

const QUIET_FRAMES = 20;
const ERROR_QUERY_COUNTS: Readonly<Record<SurfaceAuditErrorSource, number>> = { query: 1, interaction: 0 };

export interface SurfaceAuditReport {
  readonly names: Awaited<ReturnType<typeof productNameFindings>>;
  readonly forms: Awaited<ReturnType<typeof formIdentityFindings>>;
  readonly density: Awaited<ReturnType<typeof densityFindings>>;
  readonly typeRamp: Awaited<ReturnType<typeof typeRampFindings>>;
}

/** Verify concrete rendered witnesses and their ownership before any audit or measurement. */
export async function assertSurfaceReady({ name, scope, state, witnesses, errorSource }: SurfaceAuditRequest): Promise<void> {
  const page = scope.page();
  await expect(scope, `${name}: the audited scope must exist`).toBeVisible();
  for (const witness of witnesses) {
    expect(witness.page(), `${name}: a witness must belong to the audited page`).toBe(page);
    await expect(witness, `${name}: required ${state} content must render`).toBeVisible();
    const contained = await scope.evaluate((subject, element) => subject.contains(element), await witness.elementHandle());
    expect(contained, `${name}: a witness must belong to the audited scope`).toBe(true);
  }
  await expect(scope.locator('[data-slot="query-error"]:visible'), `${name}: read failure must match the selected scenario`).toHaveCount(
    state === "error" ? ERROR_QUERY_COUNTS[errorSource ?? "query"] : 0,
  );
}

/** Await the named scenario's actual content, then collect its selected page-wide census findings. */
export async function auditSurface<const Checks extends SurfaceAuditRequest["checks"]>(
  request: SurfaceAuditRequest<Checks>,
): Promise<Pick<SurfaceAuditReport, Checks[number]>> {
  const { name, scope, state, checks, requireBothFormKeys = false } = request;
  return await test.step(`Audit ${name} (${state})`, async () => {
    const page = scope.page();
    await assertSurfaceReady(request);
    await settleDom(page);
    await assertSurfaceReady(request);
    const report: SurfaceAuditReport = {
      names: checks.includes("names") ? await productNameFindings(page) : [],
      forms: checks.includes("forms") ? await formIdentityFindings(page, { both: requireBothFormKeys }) : [],
      density: checks.includes("density") ? await densityFindings(page) : [],
      typeRamp: checks.includes("typeRamp") ? await typeRampFindings(scope) : [],
    };
    return pickKeys(report, checks);
  });
}

// Quiescence stabilizes rendered geometry; it cannot establish data readiness. A playing Sprite steps its own
// `data-frame` and cell position every frame, and that step IS the motion a census must read with; it changes no box, so
// the observer treats it as the animation signal rather than as page churn. Every other mutation still resets quiet.
//
// A CSS transition runs to its end with NO DOM mutation, so frames alone can call a page settled mid-glide (the token
// ramp's motion tokens run up to 1.4 s). Before resolving, a finite animation outside the sprite must finish; a finish
// then re-arms the quiet window, so a box that lands is measured after it landed. Infinite animations (a spinner) are
// exempt by construction: they never settle, and none of them paints a box the census reads.
const SPRITE_SELECTOR = '[data-slot="sprite"]';
const SPRITE_MOTION_ATTRIBUTES: ReadonlySet<string> = new Set(["data-frame", "style"]);
async function settleDom(page: Page): Promise<void> {
  await page.evaluate(
    ([quietFrames, spriteSelector, motionAttributes]: readonly [number, string, readonly string[]]) =>
      new Promise<void>((resolve) => {
        const attributes = new Set(motionAttributes);
        const isSpriteFrame = (record: MutationRecord): boolean =>
          record.type === "attributes" &&
          record.attributeName !== null &&
          attributes.has(record.attributeName) &&
          record.target instanceof Element &&
          record.target.matches(spriteSelector);
        // The animations a census must wait out: finite, and not the sprite's own endless playing.
        const countsAsSettling = (animation: Animation): boolean => {
          // A pending animation is scheduled but has not started: it is still a box's motion, so wait it out too.
          if (animation.playState !== "running" && !animation.pending) {
            return false;
          }
          const timing = animation.effect?.getComputedTiming();
          if (timing === undefined || !Number.isFinite(timing.endTime)) {
            return false;
          }
          const target = animation.effect instanceof KeyframeEffect ? animation.effect.target : null;
          return !(target instanceof Element && target.closest(spriteSelector) !== null);
        };
        const runningFinite = (): readonly Animation[] => document.getAnimations().filter(countsAsSettling);
        let quiet = 0;
        const observer = new MutationObserver((records) => {
          if (records.every(isSpriteFrame)) {
            return;
          }
          quiet = 0;
        });
        observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
        const tick = (): void => {
          // An animation in flight is not quiet: poll it each frame and re-arm the window once it lands, so the
          // boxes it moved are measured after they landed. Polling rather than awaiting `finished` also covers a
          // transition that is canceled mid-flight (its element left): it simply stops counting.
          if (runningFinite().length > 0) {
            quiet = 0;
            requestAnimationFrame(tick);
            return;
          }
          quiet += 1;
          if (quiet < quietFrames) {
            requestAnimationFrame(tick);
            return;
          }
          observer.disconnect();
          resolve();
        };
        requestAnimationFrame(tick);
      }),
    [QUIET_FRAMES, SPRITE_SELECTOR, [...SPRITE_MOTION_ATTRIBUTES]] as const,
  );
}
