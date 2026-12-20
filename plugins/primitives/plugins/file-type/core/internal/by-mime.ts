import { seti, symbol } from "@plugins/ui/plugins/icons/core";
import mimeByExtension from "./mime-by-extension.json";
import { type FileType, type } from "./table";

/**
 * The second tier of `fileTypeOf`: a file no Seti row names is known by its
 * MIME type — extension → MIME from `mime-db` (the vendored
 * {@link MIME_BY_EXTENSION}), then MIME → one of a few KINDS below, the way a
 * freedesktop icon theme draws `x-office-presentation` for every slide format.
 * So a format `mime-db` knows draws its kind's glyph with no row of its own.
 *
 * A kind draws Seti's glyph where Seti has one that fits (word, xls, image…)
 * and a Material symbol where it has none (slides, ebooks, installers…).
 */

interface MimeKind {
  /** Does this kind take the MIME type? The first kind that matches wins. */
  readonly matches: RegExp;
  readonly type: FileType;
}

export const MIME_KINDS: readonly MimeKind[] = [
  {
    matches:
      /presentationml|opendocument\.presentation|ms-powerpoint|apple\.keynote/,
    type: type(symbol("slideshow"), "orange", "Presentation"),
  },
  {
    matches:
      /spreadsheetml|opendocument\.spreadsheet|ms-excel|apple\.numbers|^text\/csv$/,
    type: type(seti("xls"), "green", "Spreadsheet"),
  },
  {
    matches:
      /wordprocessingml|opendocument\.text|msword|apple\.pages|^application\/rtf$/,
    type: type(seti("word"), "blue", "Document"),
  },
  {
    matches: /epub|mobipocket|amazon\.mobi|djvu|fictionbook/,
    type: type(symbol("menu-book"), "orange", "Ebook"),
  },
  {
    matches: /^text\/calendar$/,
    type: type(symbol("event"), "red", "Calendar"),
  },
  {
    matches: /vcard/,
    type: type(symbol("contact-page"), "blue", "Contact card"),
  },
  {
    matches: /^message\/|ms-outlook|^application\/mbox$/,
    type: type(symbol("mail"), "blue", "Email"),
  },
  {
    matches: /gpx|google-earth|geo\+json/,
    type: type(symbol("map"), "green", "Map data"),
  },
  {
    matches: /subrip|^text\/vtt$|x-ssa/,
    type: type(symbol("subtitles"), "yellow", "Subtitles"),
  },
  {
    matches: /diskimage|iso9660|x-raw-disk-image/,
    type: type(symbol("album"), "grey", "Disk image"),
  },
  {
    matches:
      /msdos-program|msdownload|x-msi|debian-package|redhat-package-manager|android\.package-archive|x-ios-app|x-apple-installer/,
    type: type(symbol("install-desktop"), "grey", "Installer"),
  },
  {
    matches: /bittorrent/,
    type: type(symbol("download"), "green", "Torrent"),
  },
  {
    matches: /apache\.parquet|apache\.arrow/,
    type: type(seti("db"), "pink", "Dataset"),
  },
  {
    matches: /^model\/|autodesk\.fbx|x-blender/,
    type: type(seti("svg"), "blue", "3D model"),
  },
  { matches: /^image\//, type: type(seti("image"), "purple", "Image") },
  { matches: /^video\//, type: type(seti("video"), "pink", "Video") },
  { matches: /^audio\//, type: type(seti("audio"), "purple", "Audio") },
  { matches: /^font\//, type: type(seti("font"), "red", "Font") },
  {
    matches: /zip|x-tar|gzip|x-7z|x-rar|x-bzip|x-xz|zstd|x-compress|x-lzma/,
    type: type(seti("zip"), "grey", "Archive"),
  },
];

/**
 * Extensions `mime-db` does not know, with the MIME type the format is known
 * by elsewhere (shared-mime-info, the vendor). Only real gaps: a format
 * `mime-db` lists is never repeated here.
 */
const MIME_GAPS: Readonly<Record<string, string>> = {
  cr2: "image/x-canon-cr2",
  cr3: "image/x-canon-cr3",
  nef: "image/x-nikon-nef",
  arw: "image/x-sony-arw",
  orf: "image/x-olympus-orf",
  rw2: "image/x-panasonic-rw2",
  raf: "image/x-fuji-raf",
  raw: "image/x-panasonic-raw",
  icns: "image/x-icns",
  azw3: "application/vnd.amazon.mobi8-ebook",
  ass: "text/x-ssa",
  ipa: "application/x-ios-app",
  pkg: "application/x-apple-installer",
  img: "application/x-raw-disk-image",
  parquet: "application/vnd.apache.parquet",
  arrow: "application/vnd.apache.arrow.file",
};

/** Lower-case extension → MIME type, from `mime-db` (vendored by `scripts/gen-mime-table.ts`). */
const MIME_BY_EXTENSION: Readonly<Record<string, string | undefined>> =
  mimeByExtension;

/** The MIME type of a lower-case extension, or undefined when none is known. */
export function mimeTypeOfExtension(ext: string): string | undefined {
  return MIME_BY_EXTENSION[ext] ?? MIME_GAPS[ext];
}

/** The kind a lower-case extension's MIME type falls in, if any. */
export function byMimeKind(ext: string): FileType | undefined {
  const mime = mimeTypeOfExtension(ext);
  if (mime === undefined) return undefined;
  return MIME_KINDS.find((kind) => kind.matches.test(mime))?.type;
}
