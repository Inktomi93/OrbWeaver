// Source sites: a repository-relative file and offset, and its key.

/** One reference: a repository-relative file and the 0-based offset where the name starts. */
export interface Site {
  readonly file: string;
  readonly position: number;
}

export const siteKey = (site: Site): string => `${site.file}:${site.position}`;
