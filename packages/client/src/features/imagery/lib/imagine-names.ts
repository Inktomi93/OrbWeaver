// The names the /imagine dialog prints. A zero-import leaf, so a spec's node side reads them without loading the
// component graph.

/** The pressable mode group's label. */
export const IMAGINE_MODE_NAME = "Mode";

/** The imagine dialog's title. */
export const IMAGINE_DIALOG_TITLE = "Generate an image";

/** The image detail dialog's title. */
export const IMAGE_DETAIL_TITLE = "Image";

/** The image edit dialog's title, and the detail dialog's door to it. */
export const IMAGE_EDIT_NAME = "Edit image";

/** The image edit dialog's way back to the detail dialog on the same image. */
export const IMAGE_EDIT_BACK_NAME = "Back to the image";

/** The prompt field. */
export const IMAGINE_PROMPT_NAME = "Image prompt";

/** The image edit dialog's instruction field. */
export const IMAGE_EDIT_INSTRUCTION_NAME = "Edit instruction";

/** The image edit dialog's reference picker: its group name, its empty line, and each picture's name. */
export const IMAGE_EDIT_REFERENCES_NAME = "Reference pictures";
export const IMAGE_EDIT_REFERENCES_EMPTY_TEXT = "No character avatars or gallery pictures to use as a reference yet.";
export function imageEditAvatarReferenceName(characterName: string): string {
  return `${characterName}'s avatar`;
}
export function imageEditGalleryReferenceName(ordinal: number): string {
  return `Gallery picture ${String(ordinal)}`;
}
/** The line under the picker: how many of the most the edit takes are chosen. */
export function imageEditReferencesCountLabel(chosen: number, most: number): string {
  return `${String(chosen)} of ${String(most)} chosen`;
}

/** The image edit dialog's submit, by whether the edit is running. */
const IMAGE_EDIT_GENERATE_NAME = "Generate edit";
export function imageEditGenerateLabel(editing: boolean): string {
  return editing ? "Editing…" : IMAGE_EDIT_GENERATE_NAME;
}

/** What each imagery dialog says when it was opened with nothing to work on. */
export const IMAGINE_EMPTY_TEXT = "Nothing to imagine.";
export const IMAGE_DETAIL_EMPTY_TEXT = "No image selected.";
export const IMAGE_EDIT_EMPTY_TEXT = "No image to edit.";

/** The imagine dialog's collapsed advanced controls: the door, and each field's name. */
export const IMAGINE_MORE_OPTIONS_NAME = "More options";
export const IMAGINE_COUNT_NAME = "Number of images";

/** The imagine dialog's spend press: one image, and a count above one. */
export const IMAGINE_GENERATE_NAME = "Generate";
export function imagineGenerateCountLabel(count: number): string {
  return `Generate ${count} images`;
}

/** The two payers the spend line can name. */
export const IMAGINE_HOST_PAYS_TEXT = "The room's host pays";
export const IMAGINE_YOU_PAY_TEXT = "You pay";

/** The line that names who pays for a count above one. */
export function imagineCountSpendText(count: number, hostPays: boolean): string {
  return `Asks for ${count} images. ${hostPays ? IMAGINE_HOST_PAYS_TEXT : IMAGINE_YOU_PAY_TEXT} for each one that comes back, and some connections make only one.`;
}

/** The image detail dialog's provenance strip: its read in a failure line, and the state of an image with none recorded. */
export const IMAGE_PROVENANCE_READ_LABEL = "this image's details";
export const IMAGE_PROVENANCE_EMPTY_TEXT = "No generation details recorded for this image.";

/** The strip's negative prompt line, and what a picture's subject reads when that character is no longer in the library. */
export const IMAGE_PROVENANCE_NEGATIVE_LABEL = "Negative prompt";
export const IMAGE_PROVENANCE_SUBJECT_GONE = "A character no longer in your library";

/** The portrait modes' subject picker: its group name, a member's line when the host keeps its characters to itself
 *  (which withholds every portrait, named or not), and the avatar-reference choice for the picked character. */
export const IMAGINE_SUBJECT_NAME = "Picture of";
export const IMAGINE_SUBJECTS_WITHHELD_TEXT =
  "The host doesn't let members make pictures of their characters in this chat. Scene, background and typed-prompt pictures still work.";
export function imagineAvatarReferenceName(characterName: string): string {
  return `Use ${characterName}'s avatar as a reference`;
}

/** The toasts for a picture or a prompt read the host's switch refused. */
export const IMAGINE_SUBJECTS_WITHHELD_TOAST = "The host turned off members' pictures of their characters.";

/** The generate toast when the request failed for a reason no refusal names. */
export const GENERATE_FAILED_TOAST = "Couldn't generate the image.";
