import { z } from "zod";
import { liveValue } from "@plugins/network/plugins/live/core";
import {
  assetPath,
  blob,
  byteStream,
  defineEndpoint,
  type AssetPath,
} from "@plugins/infra/plugins/endpoints/core";
import { FILE_BYTES_MAX } from "@plugins/infra/plugins/paths/plugins/file-systems/core";
import { OFFICE_EXTENSIONS } from "./formats";

/**
 * The id of the LibreOffice dependency (`deps/`, host-only): the page names
 * it to `useDepSetup`, which takes ids.
 */
export const LIBREOFFICE_DEP_ID = "libreoffice";

/** What installing LibreOffice costs, as the page tells the user before they opt in. */
export const LIBREOFFICE_DOWNLOAD_HINT = "≈300 MB";
export const LIBREOFFICE_DISK_HINT = "≈800 MB";

/**
 * The largest file converted: what the page can read of a file at all
 * (file-systems' bytes read cap), so the upload never refuses a file the
 * page already holds.
 */
export const OFFICE_SOURCE_MAX_BYTES = FILE_BYTES_MAX;

/** A conversion's key: the lowercase hex sha256 of the source file's bytes. */
const KEY = /^[0-9a-f]{64}$/;

/** Whether `key` is a conversion key (64 lowercase hex characters). */
export function isOfficePdfKey(key: string): boolean {
  return KEY.test(key);
}

/**
 * Why a conversion produced no PDF:
 * - `timeout` — LibreOffice ran past its bound and was stopped;
 * - `unconvertible` — it ran and wrote nothing (the file is damaged,
 *   protected, or not what its name says). LibreOffice exits 0 then too; the
 *   absent PDF is the verdict;
 * - `error` — the conversion itself broke (a bug, a disk error): no verdict
 *   on the file. The job's run failed loudly too; this is what its page reads.
 */
export const OfficePdfFailureKindSchema = z.enum([
  "timeout",
  "unconvertible",
  "error",
]);
export type OfficePdfFailureKind = z.infer<typeof OfficePdfFailureKindSchema>;

/**
 * One source file's PDF, as the machine's cache holds it. Every arm is
 * derived from the cache folder (and, before that, from what the host can
 * do), never from memory, so a restart reads the same answer:
 *
 * - `unsupported` — this computer cannot convert (not macOS on Apple silicon,
 *   or it cannot confine a process); `reason` says which.
 * - `needs-setup` — LibreOffice is not installed (the user's Install is the
 *   way on).
 * - `missing` — nothing converted or under way: the page sends the bytes.
 * - `converting` — the bytes are here and the conversion is queued or running.
 * - `ready` — the PDF is served at `officePdfAsset(key)`.
 * - `failed` — the conversion ran and produced nothing; the retry endpoint
 *   clears it.
 */
export const OfficePdfStateSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("unsupported"), reason: z.string() }),
  z.object({ kind: z.literal("needs-setup") }),
  z.object({ kind: z.literal("missing") }),
  z.object({ kind: z.literal("converting") }),
  z.object({ kind: z.literal("ready") }),
  z.object({
    kind: z.literal("failed"),
    failure: OfficePdfFailureKindSchema,
    message: z.string(),
  }),
]);
export type OfficePdfState = z.infer<typeof OfficePdfStateSchema>;

/**
 * `file-viewer.office-pdf` — the state of one source file's PDF, by `key`
 * (the sha256 of its bytes). Pushed: the conversion job, the upload and the
 * LibreOffice install notify, so a page moves from Install to slides without
 * asking again. The machine's own (LibreOffice and the cache are on the
 * computer): under a host without one the read is `unavailable`.
 */
export const officePdf = liveValue("file-viewer.office-pdf", {
  schema: OfficePdfStateSchema,
  params: ["key"],
  refusals: ["invalid-key"],
  needsMachine: { feature: "Slides preview" },
});

/**
 * `POST /api/file-viewer/office/:key?ext=` — hand the machine a source file
 * to convert: the body is its bytes (streamed, at most
 * `OFFICE_SOURCE_MAX_BYTES`), `key` their sha256 (checked; a mismatch is a
 * 400), `ext` the type LibreOffice imports it as (from the closed list).
 * Idempotent: a file already converted or under way answers so without
 * starting anything. Refused (409) where the state is `unsupported` or
 * `needs-setup`, or the last conversion `failed` (retry first).
 */
export const ensureOfficePdf = defineEndpoint({
  route: "POST /api/file-viewer/office/:key",
  body: byteStream(),
  query: z.object({ ext: z.enum(OFFICE_EXTENSIONS) }),
  response: z.object({
    kind: z.enum(["queued", "converting", "ready"]),
  }),
  needsMachine: { feature: "Slides preview" },
});

/**
 * `POST /api/file-viewer/office/:key/retry` — forget a failed conversion, so
 * the state is `missing` again and the page sends the file once more.
 */
export const retryOfficePdf = defineEndpoint({
  route: "POST /api/file-viewer/office/:key/retry",
  needsMachine: { feature: "Slides preview" },
});

/**
 * `GET /api/file-viewer/office/:key` — the converted PDF, served as the host
 * serves a PDF (inline, `nosniff`, no sandbox: the browser's viewer refuses
 * a sandboxed document) and immutable, since the path is the source's hash.
 */
export const getOfficePdf = defineEndpoint({
  route: "GET /api/file-viewer/office/:key",
  response: blob(),
  needsMachine: { feature: "Slides preview" },
});

/** The converted PDF of the source whose sha256 is `key`, for `PdfFrame`. */
export function officePdfAsset(key: string): AssetPath {
  return assetPath(getOfficePdf, { key });
}
