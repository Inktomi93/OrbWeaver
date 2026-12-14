import type { TreeUploadPart } from "@orb/contracts/import";
import {
  encodePersonaCollisionChoices,
  PERSONA_COLLISION_CHOICES,
  PERSONA_COLLISION_FIELD,
  TREE_DRY_RUN_FIELD,
  TREE_DRY_RUN_VALUE,
  TREE_FILE_FIELD,
  TREE_LAYOUT_DECLARATIONS,
  TREE_LAYOUT_FIELD,
} from "@orb/contracts/import";

// RFC 2046 caps a multipart boundary at 70 characters. A delimiter line is `--`, the boundary and CRLF; the
// close delimiter adds a trailing `--`.
const MULTIPART_BOUNDARY_MAX_CHARS = 70;
const DASHES = "--";
const CRLF_BYTES = "\r\n".length;
const MULTIPART_DELIMITER_BYTES = DASHES.length + MULTIPART_BOUNDARY_MAX_CHARS + CRLF_BYTES;
const MULTIPART_CLOSE_BYTES = MULTIPART_DELIMITER_BYTES + DASHES.length;
// Form encoding percent-escapes `"`, CR and LF in a name or filename and turns a lone line break in a value
// into CRLF; no UTF-16 unit takes more than three UTF-8 bytes. No unit therefore encodes to more than three.
const ENCODED_BYTES_PER_UNIT = 3;
const DISPOSITION_HEADER = 'Content-Disposition: form-data; name=""';
const FILENAME_PARAMETER = '; filename=""';
const CONTENT_TYPE_HEADER = "Content-Type: ";
// The part type a browser sends for a file it has no type for.
const UNTYPED_FILE_PART_TYPE = "application/octet-stream";

function encodedBytes(text: string): number {
  return ENCODED_BYTES_PER_UNIT * text.length;
}

// The delimiter line, the headers, the blank line and the CRLF after the value.
function partFramingBytes(name: string, file: TreeUploadPart | null): number {
  const disposition = DISPOSITION_HEADER.length + encodedBytes(name) + (file === null ? 0 : FILENAME_PARAMETER.length + encodedBytes(file.path)) + CRLF_BYTES;
  const type = file === null ? 0 : CONTENT_TYPE_HEADER.length + encodedBytes(file.type === "" ? UNTYPED_FILE_PART_TYPE : file.type) + CRLF_BYTES;
  return MULTIPART_DELIMITER_BYTES + disposition + type + CRLF_BYTES + CRLF_BYTES;
}

/**
 * An upper bound on the bytes one file part adds to a tree upload's multipart body beside the file's own bytes.
 * The served tree cap limits the whole body, so a planner charges every file it packs this much on top of its size.
 */
export function treeUploadPartFramingBytes(part: TreeUploadPart): number {
  return partFramingBytes(TREE_FILE_FIELD, part);
}

/**
 * An upper bound on the bytes every tree upload's multipart body carries whatever files it holds: a layout
 * declaration, the dry-run field, any choice for each persona collision, and the close delimiter. A planner reserves this once per upload.
 */
export function treeUploadFixedFramingBytes(personaCollisionKeys: readonly string[]): number {
  const layout = Math.max(...TREE_LAYOUT_DECLARATIONS.map((value) => partFramingBytes(TREE_LAYOUT_FIELD, null) + encodedBytes(value)));
  const longestChoice = PERSONA_COLLISION_CHOICES.reduce((longest, value) => (value.length > longest.length ? value : longest));
  const collisions = personaCollisionKeys.reduce(
    (sum, key) => sum + partFramingBytes(PERSONA_COLLISION_FIELD, null) + encodedBytes(encodePersonaCollisionChoices({ [key]: longestChoice })[0] ?? ""),
    0,
  );
  const dryRun = partFramingBytes(TREE_DRY_RUN_FIELD, null) + encodedBytes(TREE_DRY_RUN_VALUE);
  return layout + dryRun + collisions + MULTIPART_CLOSE_BYTES;
}
