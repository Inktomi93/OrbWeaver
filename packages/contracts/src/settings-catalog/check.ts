import type { CatalogGroup, CatalogLeaf, CatalogSection, CatalogSettingRef, CatalogTeach } from "./types.ts";

type CatalogTree = Readonly<Record<string, CatalogGroup>>;

function teachGaps(tree: CatalogTree, teach: CatalogTeach, subject: string): readonly string[] {
  const gaps: string[] = [];
  if (teach.summary.trim().length === 0) {
    gaps.push(`${subject} has an empty summary`);
  }
  if (teach.affects.length === 0 || teach.affects.some((entry) => entry.trim().length === 0)) {
    gaps.push(`${subject} has an empty "affects" list or a blank entry`);
  }
  for (const ref of teach.related ?? []) {
    if (!refResolves(tree, ref)) {
      gaps.push(`${subject} relates to ${ref.group}/${ref.sub}::${ref.setting}, which the catalog does not hold`);
    }
  }
  return gaps;
}

function refResolves(tree: CatalogTree, ref: CatalogSettingRef): boolean {
  return tree[ref.group]?.[ref.sub]?.settings?.[ref.setting] !== undefined;
}

function leafGaps(tree: CatalogTree, leaf: CatalogLeaf, subject: string): readonly string[] {
  if (!("none" in leaf.teach)) {
    return teachGaps(tree, leaf.teach, subject);
  }
  const gaps: string[] = [];
  if (leaf.teach.none.trim().length === 0) {
    gaps.push(`${subject} opts out of teaching without a reason`);
  }
  for (const written of [leaf.key, leaf.appKey]) {
    if (written !== undefined) {
      gaps.push(`${subject} writes "${written}" and has no teaching summary`);
    }
  }
  return gaps;
}

function sectionGaps(tree: CatalogTree, section: CatalogSection, at: string): readonly string[] {
  const own = section.teach === undefined ? [] : teachGaps(tree, section.teach, `section ${at}`);
  const leaves = Object.entries(section.settings ?? {}).flatMap(([leafId, leaf]) => leafGaps(tree, leaf, `leaf ${at}::${leafId}`));
  return [...own, ...leaves];
}

/** Every way the catalog fails to teach, one line each; empty when it teaches everything.
 *
 *  A leaf with a settings `key` or an `appKey` must carry a non-blank teaching summary and a non-empty `affects`: a `none` opt-out is for
 *  a row that writes no single key. Any teaching, a section's included, must be non-blank, and a `related` ref must name a
 *  setting the catalog holds. The buddy answers from this text, so a key that teaches nothing leaves it nothing to say. */
export function catalogTeachingGaps(tree: CatalogTree): readonly string[] {
  return Object.entries(tree).flatMap(([groupId, group]) =>
    Object.entries(group).flatMap(([sectionId, section]) => sectionGaps(tree, section, `${groupId}/${sectionId}`)),
  );
}
