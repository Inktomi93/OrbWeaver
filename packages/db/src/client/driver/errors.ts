// The driver's one error shape: a SQLite failure carries its result code by name. `node:sqlite` reports every
// failure as `ERR_SQLITE_ERROR` with the numeric extended code, and SQLite's message text says "UNIQUE constraint
// failed" for a primary-key violation too, so the name is the only reading that tells the two apart
// (`../../query/db-errors.ts` classifies on it). Diagnostics log `code` (`SQLITE_BUSY`).

// Every SQLite primary and extended result code (sqlite3.h). A code newer than this table keeps its number in
// `rawCode` and reads as its primary code's name.
const SQLITE_CODE_NAMES = {
  0: "SQLITE_OK",
  1: "SQLITE_ERROR",
  2: "SQLITE_INTERNAL",
  3: "SQLITE_PERM",
  4: "SQLITE_ABORT",
  5: "SQLITE_BUSY",
  6: "SQLITE_LOCKED",
  7: "SQLITE_NOMEM",
  8: "SQLITE_READONLY",
  9: "SQLITE_INTERRUPT",
  10: "SQLITE_IOERR",
  11: "SQLITE_CORRUPT",
  12: "SQLITE_NOTFOUND",
  13: "SQLITE_FULL",
  14: "SQLITE_CANTOPEN",
  15: "SQLITE_PROTOCOL",
  16: "SQLITE_EMPTY",
  17: "SQLITE_SCHEMA",
  18: "SQLITE_TOOBIG",
  19: "SQLITE_CONSTRAINT",
  20: "SQLITE_MISMATCH",
  21: "SQLITE_MISUSE",
  22: "SQLITE_NOLFS",
  23: "SQLITE_AUTH",
  24: "SQLITE_FORMAT",
  25: "SQLITE_RANGE",
  26: "SQLITE_NOTADB",
  27: "SQLITE_NOTICE",
  28: "SQLITE_WARNING",
  100: "SQLITE_ROW",
  101: "SQLITE_DONE",
  256: "SQLITE_OK_LOAD_PERMANENTLY",
  512: "SQLITE_OK_SYMLINK",
  257: "SQLITE_ERROR_MISSING_COLLSEQ",
  513: "SQLITE_ERROR_RETRY",
  769: "SQLITE_ERROR_SNAPSHOT",
  1025: "SQLITE_ERROR_RESERVESIZE",
  1281: "SQLITE_ERROR_KEY",
  1537: "SQLITE_ERROR_UNABLE",
  516: "SQLITE_ABORT_ROLLBACK",
  261: "SQLITE_BUSY_RECOVERY",
  517: "SQLITE_BUSY_SNAPSHOT",
  773: "SQLITE_BUSY_TIMEOUT",
  262: "SQLITE_LOCKED_SHAREDCACHE",
  518: "SQLITE_LOCKED_VTAB",
  264: "SQLITE_READONLY_RECOVERY",
  520: "SQLITE_READONLY_CANTLOCK",
  776: "SQLITE_READONLY_ROLLBACK",
  1032: "SQLITE_READONLY_DBMOVED",
  1288: "SQLITE_READONLY_CANTINIT",
  1544: "SQLITE_READONLY_DIRECTORY",
  266: "SQLITE_IOERR_READ",
  522: "SQLITE_IOERR_SHORT_READ",
  778: "SQLITE_IOERR_WRITE",
  1034: "SQLITE_IOERR_FSYNC",
  1290: "SQLITE_IOERR_DIR_FSYNC",
  1546: "SQLITE_IOERR_TRUNCATE",
  1802: "SQLITE_IOERR_FSTAT",
  2058: "SQLITE_IOERR_UNLOCK",
  2314: "SQLITE_IOERR_RDLOCK",
  2570: "SQLITE_IOERR_DELETE",
  2826: "SQLITE_IOERR_BLOCKED",
  3082: "SQLITE_IOERR_NOMEM",
  3338: "SQLITE_IOERR_ACCESS",
  3594: "SQLITE_IOERR_CHECKRESERVEDLOCK",
  3850: "SQLITE_IOERR_LOCK",
  4106: "SQLITE_IOERR_CLOSE",
  4362: "SQLITE_IOERR_DIR_CLOSE",
  4618: "SQLITE_IOERR_SHMOPEN",
  4874: "SQLITE_IOERR_SHMSIZE",
  5130: "SQLITE_IOERR_SHMLOCK",
  5386: "SQLITE_IOERR_SHMMAP",
  5642: "SQLITE_IOERR_SEEK",
  5898: "SQLITE_IOERR_DELETE_NOENT",
  6154: "SQLITE_IOERR_MMAP",
  6410: "SQLITE_IOERR_GETTEMPPATH",
  6666: "SQLITE_IOERR_CONVPATH",
  6922: "SQLITE_IOERR_VNODE",
  7178: "SQLITE_IOERR_AUTH",
  7434: "SQLITE_IOERR_BEGIN_ATOMIC",
  7690: "SQLITE_IOERR_COMMIT_ATOMIC",
  7946: "SQLITE_IOERR_ROLLBACK_ATOMIC",
  8202: "SQLITE_IOERR_DATA",
  8458: "SQLITE_IOERR_CORRUPTFS",
  8714: "SQLITE_IOERR_IN_PAGE",
  8970: "SQLITE_IOERR_BADKEY",
  9226: "SQLITE_IOERR_CODEC",
  267: "SQLITE_CORRUPT_VTAB",
  523: "SQLITE_CORRUPT_SEQUENCE",
  779: "SQLITE_CORRUPT_INDEX",
  270: "SQLITE_CANTOPEN_NOTEMPDIR",
  526: "SQLITE_CANTOPEN_ISDIR",
  782: "SQLITE_CANTOPEN_FULLPATH",
  1038: "SQLITE_CANTOPEN_CONVPATH",
  1550: "SQLITE_CANTOPEN_SYMLINK",
  275: "SQLITE_CONSTRAINT_CHECK",
  531: "SQLITE_CONSTRAINT_COMMITHOOK",
  787: "SQLITE_CONSTRAINT_FOREIGNKEY",
  1043: "SQLITE_CONSTRAINT_FUNCTION",
  1299: "SQLITE_CONSTRAINT_NOTNULL",
  1555: "SQLITE_CONSTRAINT_PRIMARYKEY",
  1811: "SQLITE_CONSTRAINT_TRIGGER",
  2067: "SQLITE_CONSTRAINT_UNIQUE",
  2323: "SQLITE_CONSTRAINT_VTAB",
  2579: "SQLITE_CONSTRAINT_ROWID",
  2835: "SQLITE_CONSTRAINT_PINNED",
  3091: "SQLITE_CONSTRAINT_DATATYPE",
  283: "SQLITE_NOTICE_RECOVER_WAL",
  539: "SQLITE_NOTICE_RECOVER_ROLLBACK",
  795: "SQLITE_NOTICE_RBU",
  284: "SQLITE_WARNING_AUTOINDEX",
  279: "SQLITE_AUTH_USER",
} as const satisfies Record<number, `SQLITE_${string}`>;

/** A SQLite result code's name, such as `SQLITE_CONSTRAINT_UNIQUE`. */
type SqliteResultCode = (typeof SQLITE_CODE_NAMES)[keyof typeof SQLITE_CODE_NAMES];

// An extended code is its primary code plus a multiple of 256.
const PRIMARY_CODE_SPAN = 256;
const NAME_BY_CODE: ReadonlyMap<number, SqliteResultCode> = new Map(
  Object.entries(SQLITE_CODE_NAMES).map(([code, name]): [number, SqliteResultCode] => [Number(code), name]),
);

function codeName(rawCode: number): SqliteResultCode {
  return NAME_BY_CODE.get(rawCode) ?? NAME_BY_CODE.get(rawCode % PRIMARY_CODE_SPAN) ?? "SQLITE_ERROR";
}

/** A failure SQLite reported, by result code. `cause` holds the `node:sqlite` error. */
export class DbDriverError extends Error {
  /** The primary result code, such as `SQLITE_CONSTRAINT`. */
  public readonly code: SqliteResultCode;
  /** The extended result code, such as `SQLITE_CONSTRAINT_UNIQUE`; the primary name when SQLite gave no extension. */
  public readonly extendedCode: SqliteResultCode;
  /** SQLite's numeric extended result code. */
  public readonly rawCode: number;
  /** The zero-based statement of a batch or migration that failed; absent for a single statement. */
  public readonly statementIndex: number | undefined;

  public constructor(message: string, rawCode: number, options: { readonly cause: unknown; readonly statementIndex?: number }) {
    super(message, { cause: options.cause });
    this.name = "DbDriverError";
    this.rawCode = rawCode;
    this.code = codeName(rawCode % PRIMARY_CODE_SPAN);
    this.extendedCode = codeName(rawCode);
    this.statementIndex = options.statementIndex;
  }

  /** The same failure, placed at `statementIndex` of a batch. */
  public at(statementIndex: number): DbDriverError {
    return new DbDriverError(this.message, this.rawCode, { cause: this.cause, statementIndex });
  }
}

/** A statement sent to a closed client: the handle's owner closed it, so no SQLite call was made. */
export class DbClientClosedError extends Error {
  public readonly code = "CLIENT_CLOSED";

  public constructor() {
    super("@orb/db: the database client is closed");
    this.name = "DbClientClosedError";
  }
}

const NODE_SQLITE_ERROR = "ERR_SQLITE_ERROR";

/** Name a `node:sqlite` failure by its result code; any other error passes through unchanged. */
export function toDriverError(error: unknown): unknown {
  if (!(Error.isError(error) && "code" in error && error.code === NODE_SQLITE_ERROR && "errcode" in error && typeof error.errcode === "number")) {
    return error;
  }
  return new DbDriverError(error.message, error.errcode, { cause: error });
}
