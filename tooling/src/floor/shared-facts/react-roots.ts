// The React packages' source roots as repository path prefixes, for rules and scans that judge a file by where it lives.

/** The client's source root. */
export const CLIENT_SOURCE_ROOT = "packages/client/src/";

/** The UI package's source root. */
export const UI_SOURCE_ROOT = "packages/ui/src/";

/** Whether a POSIX path, absolute or repository-relative, lies under a source root. */
export const underRoot = (path: string, root: string): boolean => path.startsWith(root) || path.includes(`/${root}`);
