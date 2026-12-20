import { locationName } from "@plugins/infra/plugins/paths/plugins/file-systems/core";
import { useDepSetup } from "@plugins/infra/plugins/deps/plugins/setup/web";
import { Button } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { Loading } from "@plugins/primitives/plugins/loading/web";
import { PaneMessage } from "@plugins/primitives/plugins/pane/web";
import { PdfFrame } from "@plugins/primitives/plugins/embed/plugins/frame/web";
import {
  NoPreview,
  UnloadedFile,
  type FileRendererProps,
} from "@plugins/primitives/plugins/file-viewer/web";
import type { FileSource } from "@plugins/infra/plugins/paths/plugins/file-systems/core";
import {
  LIBREOFFICE_DEP_ID,
  LIBREOFFICE_DISK_HINT,
  LIBREOFFICE_DOWNLOAD_HINT,
  PRESENTATIONS,
  officeExtensionOf,
  officePdfAsset,
  type OfficeExtension,
  type OfficePdfState,
} from "../../core";
import { useOfficePdf } from "../internal/use-office-pdf";

function Waiting({ label }: { label: string }) {
  return (
    <PaneMessage>
      <Loading variant="spinner" label={label} />
    </PaneMessage>
  );
}

/**
 * A presentation as its slides: converted to PDF on this computer by
 * LibreOffice (an opt-in install) and shown in the browser's PDF viewer.
 */
export function SlidesViewImpl({ file }: FileRendererProps) {
  const ext = officeExtensionOf(file, PRESENTATIONS);
  // `supports` offered this renderer for a presentation only.
  if (ext === null)
    throw new Error(
      `[file-viewer/office] ${file.path} is not a presentation, yet the Slides tab opened it`,
    );
  return <Slides file={file} ext={ext} />;
}

function Slides({ file, ext }: { file: FileSource; ext: OfficeExtension }) {
  const view = useOfficePdf(file, ext);
  switch (view.kind) {
    case "loading":
      return <Waiting label={view.label} />;
    case "cannot":
      return <NoPreview file={file} failure={view.failure} />;
    case "state":
      return (
        <SlidesState
          file={file}
          pdfKey={view.key}
          state={view.state}
          retry={view.retry}
        />
      );
  }
}

function SlidesState({
  file,
  pdfKey,
  state,
  retry,
}: {
  file: FileSource;
  pdfKey: string;
  state: OfficePdfState;
  retry: () => Promise<void>;
}) {
  switch (state.kind) {
    case "missing":
      // The bytes are on their way to the machine.
      return <Waiting label="Sending the deck…" />;
    case "converting":
      return <Waiting label="Converting the slides…" />;
    case "ready":
      return (
        <PdfFrame
          asset={officePdfAsset(pdfKey)}
          unloaded={(src) => <UnloadedFile src={src} />}
          title={locationName(file)}
          className="block size-full border-0"
        />
      );
    case "needs-setup":
      return <NeedsLibreOffice file={file} />;
    case "unsupported":
      return (
        <NoPreview
          file={file}
          failure={{
            title: "Slides preview is not available on this computer",
            detail: state.reason,
          }}
        />
      );
    case "failed":
      return (
        <NoPreview
          file={file}
          failure={
            state.failure === "timeout"
              ? {
                  title: "The slides took too long to convert",
                  detail: "LibreOffice was stopped before it finished.",
                  technical: state.message,
                }
              : state.failure === "error"
                ? {
                    title: "The slides could not be converted",
                    detail:
                      "The conversion stopped on an error of its own, not because of this file.",
                    technical: state.message,
                  }
                : {
                    title: "LibreOffice could not read this file",
                    detail:
                      "It may be damaged, protected by a password, or not the presentation its name says.",
                    technical: state.message,
                  }
          }
          onRetry={retry}
        />
      );
  }
}

/** The opt-in: what installing LibreOffice costs, and the Install itself. */
function NeedsLibreOffice({ file }: { file: FileSource }) {
  const { setup, install } = useDepSetup([LIBREOFFICE_DEP_ID]);
  const cost = `${LIBREOFFICE_DOWNLOAD_HINT} download, ${LIBREOFFICE_DISK_HINT} on disk`;
  switch (setup.kind) {
    // `ready`: installed, and the machine's state is about to say so (the
    // install's settle pushes it).
    case "loading":
    case "ready":
      return <Waiting label="Checking LibreOffice…" />;
    case "unavailable":
      return (
        <NoPreview
          file={file}
          failure={{
            title: "Slides preview is not available here",
            detail: "It needs equin running on your computer.",
          }}
        />
      );
    case "absent":
      return (
        <NoPreview
          file={file}
          failure={{
            title: setup.update
              ? "Slides preview needs a LibreOffice update"
              : `Slides preview needs LibreOffice (${cost})`,
            detail:
              "It converts the deck to PDF on this computer, confined: nothing is sent anywhere.",
          }}
          action={
            <Button onClick={install}>
              {setup.update ? "Update LibreOffice" : "Install LibreOffice"}
            </Button>
          }
        />
      );
    case "installing":
      return (
        <NoPreview
          file={file}
          failure={{
            title: "Installing LibreOffice…",
            detail: `The slides appear when it is ready (${cost}).`,
            technical: setup.line ?? undefined,
          }}
        />
      );
    case "failed":
      return (
        <NoPreview
          file={file}
          failure={{
            title: "LibreOffice could not be installed",
            detail: "Try again, or download the file to open it elsewhere.",
            technical: setup.message,
          }}
          action={<Button onClick={install}>Try again</Button>}
        />
      );
  }
}
