// The refusal a workbench filesystem throws: an Error carrying the errno `code` a just-bash command reports, as Node's
// own fs errors carry one.

const WORKBENCH_FS_ERROR_CODES = ["EROFS", "EINVAL"] as const;
type WorkbenchFsErrorCode = (typeof WORKBENCH_FS_ERROR_CODES)[number];

export class WorkbenchFsError extends Error {
  readonly code: WorkbenchFsErrorCode;

  constructor(code: WorkbenchFsErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.code = code;
  }
}
