import {
  declaredContentType,
  type FileSource,
} from "@plugins/infra/plugins/paths/plugins/file-systems/core";
import { fileExtension } from "@plugins/primitives/plugins/file-viewer/core";

/**
 * One file type LibreOffice imports: the extension it is named with and the
 * content types it may be declared as. LibreOffice picks its import filter
 * from the extension, so a file known only by its type is converted under the
 * extension its type maps to here.
 */
export interface OfficeFileType {
  readonly ext: string;
  /** Lower-case, parameter-free, as `declaredContentType` answers them. */
  readonly contentTypes: readonly string[];
}

/** A family of office files previewed by one renderer (presentations → "Slides"). */
export interface OfficeFormat {
  readonly id: string;
  readonly types: readonly OfficeFileType[];
}

/**
 * Presentations: PowerPoint's Open XML decks (`.pptx`, the show `.ppsx`, the
 * template `.potx`, the macro-enabled `.pptm`), the binary PowerPoint 97–2003
 * `.ppt` / `.pps`, and OpenDocument's `.odp`.
 */
export const PRESENTATIONS = {
  id: "presentations",
  types: [
    {
      ext: "pptx",
      contentTypes: [
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      ],
    },
    {
      ext: "ppsx",
      contentTypes: [
        "application/vnd.openxmlformats-officedocument.presentationml.slideshow",
      ],
    },
    {
      ext: "potx",
      contentTypes: [
        "application/vnd.openxmlformats-officedocument.presentationml.template",
      ],
    },
    {
      ext: "pptm",
      contentTypes: [
        "application/vnd.ms-powerpoint.presentation.macroenabled.12",
        "application/vnd.ms-powerpoint.slideshow.macroenabled.12",
      ],
    },
    { ext: "ppt", contentTypes: ["application/vnd.ms-powerpoint"] },
    // Same binary format as `.ppt`, opening as a show; no type of its own.
    { ext: "pps", contentTypes: [] },
    {
      ext: "odp",
      contentTypes: ["application/vnd.oasis.opendocument.presentation"],
    },
  ],
} as const satisfies OfficeFormat;

/**
 * Every office format this plugin converts — a closed list. A later
 * spreadsheet or legacy `.doc` preview is one more entry here and one more
 * renderer contribution.
 */
export const OFFICE_FORMATS = [
  PRESENTATIONS,
] as const satisfies readonly OfficeFormat[];

/** Every extension a conversion may be asked for: the ensure endpoint's closed set. */
export const OFFICE_EXTENSIONS = OFFICE_FORMATS.flatMap((format) =>
  format.types.map((type) => type.ext),
) as [OfficeExtension, ...OfficeExtension[]];
export type OfficeExtension =
  (typeof OFFICE_FORMATS)[number]["types"][number]["ext"];

/**
 * The extension `file` is converted under when it is of `format`: its own,
 * when its name has one of the format's, else the one its declared type maps
 * to (a mail part named only by its type). `null` when it is not of the
 * format.
 */
export function officeExtensionOf(
  file: FileSource,
  format: OfficeFormat,
): OfficeExtension | null {
  const own = fileExtension(file.path);
  const byName = format.types.find((type) => type.ext === own);
  if (byName) return byName.ext as OfficeExtension;
  const declared = declaredContentType(file);
  if (declared === undefined) return null;
  const byType = format.types.find((type) =>
    type.contentTypes.includes(declared),
  );
  return byType ? (byType.ext as OfficeExtension) : null;
}

/** Whether `ext` is one of the closed set (the machine's own check of a name it is handed). */
export function isOfficeExtension(ext: string): ext is OfficeExtension {
  return (OFFICE_EXTENSIONS as readonly string[]).includes(ext);
}
