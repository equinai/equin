import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useLive } from "@plugins/network/plugins/live/web";
import {
  foldResource,
  ResourceErrorInline,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import {
  defineRoute,
  Pane,
  PaneChrome,
  PaneMessage,
} from "@plugins/primitives/plugins/pane/web";
import {
  FileContent,
  FileExpandButton,
  FileTabs,
  useFileRenderers,
  type FileRenderersHandle,
} from "@plugins/primitives/plugins/file-viewer/web";
import { Placeholder } from "@plugins/primitives/plugins/css/plugins/placeholder/web";
import { Loading } from "@plugins/primitives/plugins/loading/web";
import { mailApp } from "@plugins/apps/plugins/mail/plugins/shell/core";
import { Scroll } from "@plugins/primitives/plugins/css/plugins/scroll/web";
import {
  Inset,
  Stack,
} from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { ImageGallery } from "@plugins/primitives/plugins/overlay/plugins/image-viewer/web";
import {
  attachedMessageId,
  isAttachedMessage,
  mailMessage,
  type ReaderAttachment,
  type ReaderMessage,
} from "../core";
import { attachmentFile, attachmentName } from "./internal/attachment-file";
import { Message } from "./components/thread-reader";

/**
 * One file of a message, beside the thread (or beside the list alone — the
 * list is Mail's pinned index):
 * `/mail/attachment/<thread>/<message>/<part>`. Its whole address is its own (no
 * parent route): it reads the message (`mailMessage` — one of the thread's,
 * or one attached to another) for the file. An attached message (a forwarded
 * mail) is drawn as the reader draws a message; any other file in the file
 * viewer, over the attachment route's bytes as an endpoint-served file (a
 * stranger's: nothing in it runs), its renderer tabs in the pane's header.
 */
export const mailAttachmentPane = Pane.define({
  route: defineRoute({
    id: "mail-attachment",
    segment: "attachment/:threadId/:messageId/:partId",
  }),
  app: mailApp,
  useResolve: false,
  title: { useText: useAttachmentTitle, fallback: "Attachment" },
  component: MailAttachmentPaneView,
});

type AttachmentParams = {
  threadId: string;
  messageId: string;
  partId: string;
};

/** The file `partId` names in a message as read (`null`: not in it any more). */
function findAttachment(
  message: ReaderMessage,
  partId: string,
): ReaderAttachment | null {
  return message.attachments.find((a) => a.partId === partId) ?? null;
}

function useAttachmentTitle(params: AttachmentParams): string | undefined {
  const read = useLive(mailMessage, {
    threadId: params.threadId,
    messageId: params.messageId,
  });
  // Unknown until the message is read (or when it cannot be): the pane's own
  // body says which; the title waits.
  return foldResource(read, {
    loading: () => undefined,
    error: () => undefined,
    ready: (message) => {
      const attachment = findAttachment(message, params.partId);
      return attachment === null ? undefined : attachmentName(attachment);
    },
  });
}

/** The body's renderer tabs, handed to the header item (`null`: no file yet). */
const RenderersContext = createContext<FileRenderersHandle | null>(null);

/**
 * The active renderer's Expand — a header item of its own: a header bar item
 * is one control.
 */
export function MailAttachmentExpand(): ReactNode {
  const renderers = useContext(RenderersContext);
  if (renderers === null) return null;
  return <FileExpandButton renderers={renderers} />;
}

/** The renderer tabs — a header item. */
export function MailAttachmentTabs(): ReactNode {
  const renderers = useContext(RenderersContext);
  if (renderers === null) return null;
  return <FileTabs {...renderers} />;
}

function MailAttachmentPaneView() {
  const params = mailAttachmentPane.useParams();
  const read = useLive(mailMessage, {
    threadId: params.threadId,
    messageId: params.messageId,
  });
  let body: ReactNode;
  switch (read.status) {
    case "loading":
      body = <Loading />;
      break;
    case "error":
      body = (
        <ResourceErrorInline
          variant="block"
          subject="this message"
          error={read.error}
          refetch={read.refetch}
        />
      );
      break;
    case "ready": {
      const attachment = findAttachment(read.data, params.partId);
      if (attachment !== null && isAttachedMessage(attachment)) {
        return (
          <AttachedMessage
            threadId={params.threadId}
            messageId={attachedMessageId(params.messageId, attachment.partId)}
          />
        );
      }
      if (attachment !== null) {
        return (
          <AttachmentViewer
            threadId={params.threadId}
            messageId={params.messageId}
            attachment={attachment}
          />
        );
      }
      body = <Placeholder>This file is no longer in the message.</Placeholder>;
      break;
    }
  }
  return (
    <PaneChrome pane={mailAttachmentPane} layout="fill">
      <PaneMessage>{body}</PaneMessage>
    </PaneChrome>
  );
}

function AttachmentViewer({
  threadId,
  messageId,
  attachment,
}: {
  threadId: string;
  messageId: string;
  attachment: ReaderAttachment;
}): ReactNode {
  const file = useMemo(
    () => attachmentFile(threadId, messageId, attachment),
    [threadId, messageId, attachment],
  );
  const renderers = useFileRenderers({ file });
  return (
    <RenderersContext.Provider value={renderers}>
      <PaneChrome pane={mailAttachmentPane} layout="fill">
        <FileContent file={file} renderers={renderers} />
      </PaneChrome>
    </RenderersContext.Provider>
  );
}

/**
 * A message attached to another (a forwarded mail), read whole and drawn as
 * the reader draws a message — its subject, who, when, its body framed, its
 * own files (opening beside it as the thread's do).
 */
function AttachedMessage({
  threadId,
  messageId,
}: {
  threadId: string;
  /** The attached message's own id (`attachedMessageId`). */
  messageId: string;
}): ReactNode {
  const read = useLive(mailMessage, { threadId, messageId });
  const now = useMemo(() => new Date(), []);
  let body: ReactNode;
  switch (read.status) {
    case "loading":
      body = (
        <PaneMessage>
          <Loading />
        </PaneMessage>
      );
      break;
    case "error":
      body = (
        <PaneMessage>
          <ResourceErrorInline
            variant="block"
            subject="this attached message"
            error={read.error}
            refetch={read.refetch}
          />
        </PaneMessage>
      );
      break;
    case "ready": {
      const m = read.data;
      body = (
        // Its image files are one gallery: ← / → steps between them.
        <ImageGallery>
          <Scroll fill data-mail-attached-message={m.id}>
            <Inset x="xl" t="lg" b="xl">
              <Stack gap="md">
                <Text as="h2" variant="title" className="tracking-tight">
                  {m.subject === "" ? "(no subject)" : m.subject}
                </Text>
                <Message
                  threadId={threadId}
                  message={m}
                  now={now}
                  folded={false}
                  onToggle={undefined}
                />
              </Stack>
            </Inset>
          </Scroll>
        </ImageGallery>
      );
      break;
    }
  }
  return (
    <PaneChrome pane={mailAttachmentPane} layout="fill">
      {body}
    </PaneChrome>
  );
}
