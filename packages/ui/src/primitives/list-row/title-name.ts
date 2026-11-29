/** The dot between a row's name and its qualifier, in both the painted line and the accessible name. */
export const TITLE_QUALIFIER_SEPARATOR = " · ";

/** A row's whole name: the title, then its qualifier when it has one. A label outside a row (a chart bar) reads the same. */
export function qualifiedTitleName(title: string, qualifier: string | undefined): string {
  return qualifier === undefined ? title : `${title}${TITLE_QUALIFIER_SEPARATOR}${qualifier}`;
}
