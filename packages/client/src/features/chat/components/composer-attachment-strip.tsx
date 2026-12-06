// The composer's PENDING-ATTACHMENT strip (apart from composer.tsx): one thumb + remove button per picked file, image (CrossfadeImage),
// video (BackgroundVideo first-frame/loop), or a recording or file as its kind's glyph and its name, by the FILE's mime. The
// object-URL lifecycle lives in `use-composer-attachments.ts`; this is render-only.

import { BackgroundVideo } from "@orb/ui/background-video";
import { Badge } from "@orb/ui/badge";
import { Button } from "@orb/ui/button";
import { CrossfadeImage } from "@orb/ui/crossfade-image";
import { FileText, Icon, Volume2, X } from "@orb/ui/icons";
import { Row } from "@orb/ui/layout";
import { removeActionName } from "@orb/ui/lib";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { Tip } from "#components";
import type { PendingAttachment } from "../hooks/use-composer-attachments.ts";
import { Track } from "../lib/chat-track.tsx";

const VIDEO_MIME_PREFIX = "video/";
const IMAGE_MIME_PREFIX = "image/";
const AUDIO_MIME_PREFIX = "audio/";

// A picked file as the strip shows it: a picture, a video frame, or a recording or file named beside its glyph.
function AttachmentThumb({ attachment }: { readonly attachment: PendingAttachment }): ReactElement {
  const { file, url } = attachment;
  if (file.type.startsWith(VIDEO_MIME_PREFIX)) {
    // A muted first-frame/loop thumb (#317) — BackgroundVideo bakes the policy (muted, no controls,
    // aria-hidden, reduced-motion stills to the first frame); the remove button carries the file name
    // for the accessibility tree, mirroring the image arm's alt.
    return <BackgroundVideo src={url} rounded="base" size="hero" />;
  }
  if (file.type.startsWith(IMAGE_MIME_PREFIX)) {
    return <CrossfadeImage src={url} alt={`Attachment preview: ${file.name}`} aspectRatio={1} fit="cover" rounded="base" size="hero" />;
  }
  return (
    <Row gap="field" align="center" minWidth="shrinks" data-slot="composer-attachment-file">
      <Icon icon={file.type.startsWith(AUDIO_MIME_PREFIX) ? Volume2 : FileText} size="md" />
      {/* The whole name stays in the text, so assistive tech reads it; Remove's tip shows what the cut hides. */}
      <Text as="span" voice="quiet" truncate={true}>
        {file.name}
      </Text>
    </Row>
  );
}

function AttachmentPreview({
  attachment,
  refused,
  onRemove,
}: {
  readonly attachment: PendingAttachment;
  /** The server refused this file on the last send. */
  readonly refused: boolean;
  readonly onRemove: () => void;
}): ReactElement {
  return (
    // Never wider than the strip: a long file name truncates inside the tile, and Remove stays on screen beside it.
    <Row gap="field" align="center" cap="fit" minWidth="shrinks" data-refused={refused ? "" : undefined} data-slot="composer-attachment">
      <AttachmentThumb attachment={attachment} />
      {refused ? (
        <Badge size="sm" tone="destructive">
          Can&apos;t send
        </Badge>
      ) : null}
      <Tip text={attachment.file.name}>
        <Button type="button" variant="ghost" square={true} aria-label={removeActionName(attachment.file.name)} onClick={onRemove} shape="pill">
          <Icon icon={X} size="sm" />
        </Button>
      </Tip>
    </Row>
  );
}

/** The pending-attachment strip: renders nothing when no files are picked. */
export function ComposerAttachmentStrip({
  attachments,
  refused,
  onRemove,
}: {
  readonly attachments: readonly PendingAttachment[];
  /** The file the server refused on the last send, marked on its tile. */
  readonly refused: File | null;
  readonly onRemove: (index: number) => void;
}): ReactElement | null {
  if (attachments.length === 0) {
    return null;
  }
  return (
    <Track of={Row} track="composer" gap="field" align="center" data-slot="composer-attachments" wrap={true}>
      {attachments.map((attachment, index) => (
        <AttachmentPreview key={attachment.url} attachment={attachment} refused={attachment.file === refused} onRemove={(): void => onRemove(index)} />
      ))}
    </Track>
  );
}
