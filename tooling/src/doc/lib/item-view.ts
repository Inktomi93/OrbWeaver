// The two narrow views of an item `show` prints besides its whole file: one line of its fields, and only the
// sections the caller names. Pure over a parsed item and its source.
import type { ItemEditFlag, WorkItem } from "../contract/types.ts";
import { sectionText, splitDocument } from "./frontmatter-write.ts";
import { padId } from "./names.ts";
import { ITEM_SECTIONS } from "./templates.ts";

const NO_PRIORITY = "triage";
const NO_CHALLENGE = "unranked";
const EMPTY = "-";

/** `0012 open P1 B area=docs lane=- plan=alpha | Title`: the title last, because it holds spaces. */
export function briefLine(item: WorkItem): string {
  const fields = [
    padId(item.id),
    item.state,
    item.priority ?? NO_PRIORITY,
    item.challenge ?? NO_CHALLENGE,
    `area=${item.area ?? EMPTY}`,
    `lane=${item.lane ?? EMPTY}`,
    `plan=${item.plan ?? EMPTY}`,
  ];
  return `${fields.join(" ")} | ${item.title}`;
}

/** The named sections of an item file, each under its `## ` heading, in the template's order. */
export function sectionsView(source: string, flags: readonly ItemEditFlag[]): readonly string[] {
  const { body } = splitDocument(source);
  return ITEM_SECTIONS.filter((section) => section.flag !== null && flags.includes(section.flag)).flatMap((section) => [
    `## ${section.name}`,
    "",
    sectionText(body, section.name),
    "",
  ]);
}
