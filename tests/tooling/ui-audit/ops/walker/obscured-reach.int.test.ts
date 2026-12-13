// THE OBSCURED CENSUS'S REVEAL, both directions, through the real CLI (lane cb-audit-viewport, 2026-09-20).
//
// MIRRORS `ops/walker/census-collision.ts` — `askObscuredCentre` + `recenterObscuredCandidate`, whose
// headers carry the incident. What this file pins is the discrimination a reader depends on: an
// UNANSWERABLE-WHERE-IT-STANDS subject is revealed and measured; a genuinely unanswerable one still
// withholds.
//
// WHAT WAS BROKEN. The census re-centred a candidate whose centre was OUTSIDE the frame, but not one
// whose in-frame centre hit-tested NULL — and Chrome answers null from `innerHeight - 0.5` upward
// (measured: at a 1000px viewport, y=999.4 hits, y=999.5 is null) while `pointInFrame` admits anything
// below `innerHeight`. So a subject straddling the fold was counted unaskable, and because ANY withheld
// member withholds the whole tool verdict, one such subject turned the entire run into a NO VERDICT.
//
// IT WAS A LOTTERY, WHICH IS WHY IT HAD TO BE FIXED AND NOT DOCUMENTED. `snap --file
// <connections editor mock> --design-audit --viewport 1400x1000` exited 2 naming
// `span.fk centre=143,1000 rect=57,991..229,1009 hit-test-null`; the SAME file at `--viewport 1400x2400`
// exited 0 with `unaskable=0`. Nothing about the drawing changed — a taller viewport put a different
// element on the fold. Any page can draw that ticket, and a no-verdict nobody investigates is worse than
// a finding nobody reads.
//
// WHY THIS TIER. `elementFromPoint` is the compositor; there is no unit-testable surface for "the browser
// declines to answer at this coordinate", and the sub-pixel boundary is the whole mechanism.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { nonEmpty } from "@orb/testkit/iso";
import type { RelationalPopulationReport } from "@orb/testkit/node";
import { AUDIT_ARGV, configureRelationalCliBudget, expectPopulation, RELATIONAL_CLI_TIMEOUT_MS, readAuditReport, relationalDocument } from "@orb/testkit/node";
import type { ToolFixtures } from "@orb/testkit/tooling";
import { auditRuleTest, expect, test } from "@orb/testkit/tooling";

configureRelationalCliBudget();

const VIEWPORT = "800x1000";

/** THE FOLD SUBJECT, placed by arithmetic rather than by luck: `top: 990px` + `height: 19px` puts its
 *  centre at y=999.5 in a 1000px viewport — inside `pointInFrame`, inside the null band. The page is
 *  3000px tall so the reveal has somewhere to scroll TO, and the fixture offers no interactive control,
 *  so nothing else in the walk moves the page before the obscured census reads it. */
const FOLD_SUBJECT = `<div style="height:3000px">
  <span id="fold" style="position:absolute;top:990px;left:40px;height:19px;background:#333">a label straddling the fold</span>
</div>`;

test("a subject on the viewport fold is revealed and MEASURED, not withheld", async ({ runSnap, scratch }) => {
  await writeFile(join(scratch, "obscured-fold.html"), relationalDocument(FOLD_SUBJECT));
  const res = await runSnap(["--file", join(scratch, "obscured-fold.html"), "--viewport", VIEWPORT, ...AUDIT_ARGV], {
    timeoutMs: RELATIONAL_CLI_TIMEOUT_MS,
  });

  // THE DEFECT PROOF. Before the repair this read `obscured-unaskable=1` and the run was a NO VERDICT.
  expect(res.stdout, "a fold subject is reachable by scrolling, so its verdict is owed").toContain("obscured-unaskable=0");
  expect(res.stdout, "and the run keeps its verdict, which is the whole cost of the defect").toContain("design-audit=measured");
  expect(res.stdout).not.toContain("produced no compositor verdict after re-centring");
  expectPopulation(await readAuditReport(res.stdout), "obscured-target", { kind: "judged" });
});

/** THE CONTROL IN THE OTHER DIRECTION — a subject the reveal genuinely cannot make answerable.
 *  `position: fixed` is the discriminator doing the work: it is viewport-anchored, so `scrollIntoView`
 *  moves it nowhere, and it adds NO width to the document, so this fixture cannot accidentally trip the
 *  sibling viewport-frame refusal and let a second cause carry the assertion. Its centre-x sits at
 *  1500 in an 800px viewport and stays there. */
const UNREACHABLE_SUBJECT = `<span id="unreachable" style="position:fixed;left:0;top:200px;width:3000px;height:20px;background:#333">a label whose centre is off the frame wherever you scroll</span>`;

test("a subject the reveal cannot make answerable STILL withholds its verdict", async ({ runSnap, scratch }) => {
  await writeFile(join(scratch, "obscured-unreachable.html"), relationalDocument(UNREACHABLE_SUBJECT));
  const res = await runSnap(["--file", join(scratch, "obscured-unreachable.html"), "--viewport", VIEWPORT, ...AUDIT_ARGV], {
    timeoutMs: RELATIONAL_CLI_TIMEOUT_MS,
  });

  // #797 SURVIVES — ITS INPUT CHANGED. The repair stopped counting "we asked in the wrong place" as
  // "we asked and got nothing"; it did not weaken the refusal, and a fix that silenced this row would
  // have traded a false no-verdict for a false clean.
  expect(res.stdout, "a centre that is off the frame wherever you scroll is still unaskable").toContain("obscured-unaskable=1");
  expect(res.stdout).toContain("produced no compositor verdict after re-centring");
  expect(res.stdout, "and the subject is NAMED with its reason, never a bare count").toMatch(/#unreachable centre=.* centre-outside-frame/u);
  expect(res.stdout).toContain("design-audit=NO-VERDICT");
  await expect(res).toExitWith(2);
});

// ── THE CENSUS ITSELF (moved here with its subject, from census-collision.int.test.ts) ──
//
// The four arms below were authored against `ops/walker/census-collision.ts` while the obscured census
// still lived inside it. The census moved to `ops/walker/obscured-reach.ts`; these moved WITH it, because
// a spec whose name resolves to a file that is not its subject tests the wrong module.

test("obscured targets scan past the old cap and retain a later distinct collision decision", async ({ runSnap, scratch }) => {
  const collision = (
    home: string,
    loser: string,
    winner: string,
    text: string,
  ): string => `<div data-slot="${home}" style="position:relative;width:180px;height:24px">
  <span data-slot="${loser}" style="position:absolute;left:0;top:0;width:48px;height:20px;background:#333">${text}</span>
  <button data-slot="${winner}" style="position:absolute;left:12px;top:0;width:80px;height:20px">Go</button>
</div>`;
  const repeated = Array.from({ length: 23 }, () => collision("cast-row", "rule-count", "start", "2 rules")).join("");
  const distinct = collision("archive-row", "archive-label", "delete", "Archive");
  await writeFile(join(scratch, "obscured-populations.html"), relationalDocument(`${repeated}${distinct}`));
  const auditRun = await runSnap(["--file", join(scratch, "obscured-populations.html"), ...AUDIT_ARGV], { timeoutMs: RELATIONAL_CLI_TIMEOUT_MS });
  const report = await readAuditReport(auditRun.stdout);
  expect(report.findings.filter(({ rule }) => rule === "obscured-target")).toHaveLength(2);
  expect(report.populationAccounting?.["obscured-target"]).toMatchObject({
    affected: 24,
    populations: 2,
    emitted: 6,
    withheld: { cap: 18 },
  });
});

test("obscured withholding names the exact partially visible subject and centre", async ({ runSnap, scratch }) => {
  await writeFile(
    join(scratch, "obscured-unaskable.html"),
    relationalDocument('<p data-slot="edge-copy" style="position:fixed;left:-80px;top:20px;width:100px;height:24px">Edge copy</p>'),
  );
  const result = await runSnap(["--file", join(scratch, "obscured-unaskable.html"), "--viewport", "400x240", ...AUDIT_ARGV], {
    timeoutMs: RELATIONAL_CLI_TIMEOUT_MS,
  });
  const report = await readAuditReport(result.stdout);

  expect(result.code).toBe(2);
  expect(report.obscuredUnaskable).toEqual([
    expect.objectContaining({
      selector: expect.stringContaining("data-slot=edge-copy"),
      reason: "centre-outside-frame",
      centre: expect.objectContaining({ x: -30 }),
    }),
  ]);
  expect(report.populationAccounting?.["obscured-target"]).toMatchObject({ candidates: 1, judged: 0, withheld: { unaskable: 1 } });
});

test("obscured census recentres a partially visible subject before judging its centre", async ({ runSnap, scratch }) => {
  await writeFile(
    join(scratch, "obscured-recentred.html"),
    relationalDocument(
      '<div style="height:220px"></div><button data-slot="bottom-action" style="display:block;width:160px;height:80px">Bottom action</button>',
    ),
  );
  const result = await runSnap(["--file", join(scratch, "obscured-recentred.html"), "--viewport", "400x240", ...AUDIT_ARGV], {
    timeoutMs: RELATIONAL_CLI_TIMEOUT_MS,
  });
  const report = await readAuditReport(result.stdout);

  expect(result.code).toBe(0);
  expect(report.obscuredRecentred).toBe(1);
  expect(report.obscuredUnaskable).toEqual([]);
  expect(report.populationAccounting?.["obscured-target"]).toMatchObject({ candidates: 1, judged: 1, withheld: { unaskable: 0 } });
});

/** A short scroller whose third button overflows its box and sits over the next sibling's pixels. A tap
 *  scrolls the scroller and reaches the button, so that is not a collision. */
const scrollerWith = (extra: string): string => `<div style="position:relative">
  <div data-slot="rail" style="height:100px;width:200px;overflow-y:auto">
    <button data-slot="first" style="display:block;width:160px;height:60px">First</button>
    <button data-slot="second" style="display:block;width:160px;height:60px">Second</button>
    <button data-slot="third" style="display:block;width:160px;height:60px">Third</button>
    ${extra}
  </div>
  <div data-slot="footer" style="height:100px;width:200px"><button data-slot="footer-action" style="display:block;width:160px;height:90px">Footer</button></div>
</div>`;

test("a target clipped by a scroll ancestor is reachable by scrolling, not obscured", async ({ runSnap, scratch }) => {
  await writeFile(join(scratch, "obscured-scroll-clipped.html"), relationalDocument(scrollerWith("")));
  const result = await runSnap(["--file", join(scratch, "obscured-scroll-clipped.html"), ...AUDIT_ARGV], { timeoutMs: RELATIONAL_CLI_TIMEOUT_MS });
  const report = await readAuditReport(result.stdout);

  expect(nonEmpty(report.findings).filter(({ rule }) => rule === "obscured-target")).toEqual([]);
});

test("a target still covered after the scroller reveals it reports", async ({ runSnap, scratch }) => {
  const cover = '<button data-slot="cover" style="position:absolute;left:0;top:120px;width:160px;height:60px">Cover</button>';
  await writeFile(
    join(scratch, "obscured-scroll-covered.html"),
    relationalDocument(scrollerWith(cover).replace("overflow-y:auto", "overflow-y:auto;position:relative")),
  );
  const result = await runSnap(["--file", join(scratch, "obscured-scroll-covered.html"), ...AUDIT_ARGV], { timeoutMs: RELATIONAL_CLI_TIMEOUT_MS });
  const report = await readAuditReport(result.stdout);

  expect(report.findings.filter(({ rule }) => rule === "obscured-target")).not.toEqual([]);
});

test("obscured census keeps a null compositor answer withheld after the centre is in frame", async ({ runSnap, scratch }) => {
  await writeFile(
    join(scratch, "obscured-hit-test-null.html"),
    relationalDocument(`<span data-slot="null-hit" style="display:block;width:120px;height:40px">Null answer</span>
<script>Object.defineProperty(document, "elementFromPoint", { value: function () { return null; } });</script>`),
  );
  const result = await runSnap(["--file", join(scratch, "obscured-hit-test-null.html"), "--viewport", "400x240", ...AUDIT_ARGV], {
    timeoutMs: RELATIONAL_CLI_TIMEOUT_MS,
  });
  const report = await readAuditReport(result.stdout);

  expect(result.code).toBe(2);
  expect(report.obscuredUnaskable).toEqual([expect.objectContaining({ selector: expect.stringContaining("data-slot=null-hit"), reason: "hit-test-null" })]);
  expect(report.populationAccounting?.["obscured-target"]).toMatchObject({ candidates: 1, judged: 0, withheld: { unaskable: 1 } });
});

// ── THE INK-END PROBE: text whose end runs under a sibling control ─────────────
// The Characters list band at 1280: the title and its census sit in one run, and the inline New character
// button paints over the last digits while the title keeps its own centre. The three bands change only
// the button's inline start and whether the title cuts its own run.
const listBand = (
  titleStyle: string,
  buttonMargin: string,
): string => `<div data-slot="list-band" style="display:flex;align-items:center;width:360px;height:32px;background:#000">
  <span data-slot="band-title" style="flex:none;font-size:16px;white-space:nowrap;color:#fff;${titleStyle}">Characters 326</span>
  <button data-slot="band-new" type="button" style="flex:none;margin-left:${buttonMargin};height:28px;padding:0 8px;background:#333;color:#fff;border:0">New character</button>
</div>`;

async function auditBand(scratch: string, runSnap: ToolFixtures["runSnap"], name: string, body: string): Promise<RelationalPopulationReport> {
  await writeFile(join(scratch, `${name}.html`), relationalDocument(body));
  const result = await runSnap(["--file", join(scratch, `${name}.html`), ...AUDIT_ARGV], { timeoutMs: RELATIONAL_CLI_TIMEOUT_MS });
  return await readAuditReport(result.stdout);
}

auditRuleTest(
  [{ rule: "obscured-target", kind: "fires", reason: "the census digits are painted under the inline button while the title keeps its centre" }],
  "a title whose census runs under the inline button fails obscured-target",
  async ({ runSnap, scratch }) => {
    const report = await auditBand(scratch, runSnap, "band-census-under-button", listBand("", "-24px"));
    expect(report.findings.filter(({ rule }) => rule === "obscured-target")).toEqual([
      expect.objectContaining({ selector: expect.stringContaining("band-title"), value: expect.stringContaining("band-new") }),
    ]);
  },
);

auditRuleTest(
  [
    {
      rule: "obscured-target",
      kind: "silent",
      reason: "the same band with the button clear of the title has nothing under a control",
      disposition: { kind: "judged" },
    },
  ],
  "a title clear of the inline button is judged clean",
  async ({ runSnap, scratch }) => {
    const report = await auditBand(scratch, runSnap, "band-census-clear", listBand("", "8px"));
    expect(report.populationAccounting?.["obscured-target"]).toMatchObject({ affected: 0, withheld: { unaskable: 0 } });
    return report;
  },
);

auditRuleTest(
  [
    {
      rule: "obscured-target",
      kind: "silent",
      reason: "a title cut by its own clip paints no glyph past the clip, so the button beside the clip covers nothing",
      disposition: { kind: "judged" },
    },
  ],
  "a title truncated before the inline button is judged clean",
  async ({ runSnap, scratch }) => {
    const report = await auditBand(scratch, runSnap, "band-census-cut", listBand("width:80px;overflow:hidden", "0px"));
    expect(report.populationAccounting?.["obscured-target"]).toMatchObject({ affected: 0, withheld: { unaskable: 0 } });
    return report;
  },
);

// ── A DESIGNED OVERLAY IS NOT A COLLISION ─────────────────────────────────────
// @orb/ui's `declaresOverlay` names a designed overlay on both boxes: a hovered chat row's floated actions lie over the end of the
// row's body text. The census reads the declaration and counts the subject as excluded(declaredOverlay), so it never reads as a
// mis-tap. The four documents below change only what the declaration names: the same geometry, the same ink under the same button.
const OVERLAY = "row-actions-over-body";
const OTHER_OVERLAY = "message-controls-over-art";

const overlayRow = (
  bodyDeclares: string,
  controlsDeclare: string,
  controlsLiveInBody = false,
): string => `<div data-slot="overlay-row" style="position:relative;width:300px;height:32px;background:#000">
  <div data-slot="overlay-body" ${bodyDeclares} style="width:300px;height:32px">
    <span data-slot="overlay-title" style="font-size:16px;white-space:nowrap;color:#fff">Characters 326</span>${
      controlsLiveInBody
        ? `<button data-slot="overlay-action" type="button" style="position:absolute;top:2px;left:90px;width:80px;height:28px;background:#333;color:#fff;border:0">Go</button>`
        : ""
    }
  </div>${
    controlsLiveInBody
      ? ""
      : `
  <div data-slot="overlay-controls" ${controlsDeclare} style="position:absolute;top:2px;left:90px">
    <button data-slot="overlay-action" type="button" style="width:80px;height:28px;background:#333;color:#fff;border:0">Go</button>
  </div>`
  }
</div>`;
const declare = (relation: string): string => `data-overlay-relation="${relation}"`;

auditRuleTest(
  [
    {
      rule: "obscured-target",
      kind: "silent",
      reason: "the body and the controls over it name one relation, so the title under the button is the declared design",
      disposition: { kind: "excluded", reason: "declaredOverlay" },
    },
  ],
  "text under a control that its own box declares as a designed overlay is excluded, not found",
  async ({ runSnap, scratch }) => {
    const report = await auditBand(scratch, runSnap, "overlay-declared", overlayRow(declare(OVERLAY), declare(OVERLAY)));
    expect(nonEmpty(report.findings).filter(({ rule }) => rule === "obscured-target")).toEqual([]);
    expect(report.populationAccounting?.["obscured-target"]).toMatchObject({ affected: 0, withheld: { unaskable: 0 } });
    return report;
  },
);

const UNDECLARED_ARMS = [
  { name: "declare different relations", body: declare(OVERLAY), controls: declare(OTHER_OVERLAY), inBody: false },
  { name: "leave the controls box undeclared", body: declare(OVERLAY), controls: "", inBody: false },
  { name: "put the control in the declaring body itself", body: declare(OVERLAY), controls: "", inBody: true },
] as const;

for (const { name, body, controls, inBody } of UNDECLARED_ARMS) {
  auditRuleTest(
    [{ rule: "obscured-target", kind: "fires", reason: `the same title under the same button still fails when the boxes ${name}` }],
    `text under a control still fails obscured-target when the boxes ${name}`,
    async ({ runSnap, scratch }) => {
      const report = await auditBand(scratch, runSnap, `overlay-${name.replaceAll(" ", "-")}`, overlayRow(body, controls, inBody));
      expect(report.findings.filter(({ rule }) => rule === "obscured-target")).toEqual([
        expect.objectContaining({ selector: expect.stringContaining("overlay-title"), value: expect.stringContaining("overlay-action") }),
      ]);
    },
  );
}
