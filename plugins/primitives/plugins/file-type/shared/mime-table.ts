/**
 * The extension → MIME table the file-type categories read
 * (`core/internal/mime-by-extension.json`), rendered from
 * `mime-types` (jshttp, over `mime-db`: IANA, Apache and nginx — ~1,200
 * extensions). Written by `scripts/gen-mime-table.ts`; the
 * `file-type:mime-table-in-sync` check fails when the committed file no longer
 * matches the installed package, so an npm update of `mime-types` / `mime-db`
 * lands with its table regenerated.
 *
 * Generated rather than imported: the database is ~200 KB of JSON (charsets,
 * sources, compressibility) and every page that draws a file icon would ship
 * it; the table keeps the one fact read here.
 */

export const MIME_TABLE_REL_PATH =
  "plugins/primitives/plugins/file-type/core/internal/mime-by-extension.json";

/** `application/octet-stream` says only "bytes": it names no kind, so it is left out. */
const UNINFORMATIVE = "application/octet-stream";

/**
 * The table's JSON: lower-case extension (no dot) → MIME type, sorted, from
 * `mime-types`' extension → type map. JSON, not a `*.generated.ts` module: the
 * build never writes it (it is vendored from a package, like
 * `ui/icons/saved-names`' `symbol-names.json`), so it is no build manifest.
 */
export function renderMimeTable(
  types: Readonly<Record<string, string>>,
): string {
  const table: Record<string, string> = {};
  for (const ext of Object.keys(types).sort()) {
    const mime = types[ext];
    if (mime !== undefined && mime !== UNINFORMATIVE) table[ext] = mime;
  }
  return `${JSON.stringify(table, null, 2)}\n`;
}
