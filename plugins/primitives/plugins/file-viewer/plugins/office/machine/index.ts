import type { MachinePluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { ExternalService } from "@plugins/integrations/plugins/billing/server";
import {
  ensureOfficePdf,
  getOfficePdf,
  libreOfficeDownloadsService,
  retryOfficePdf,
} from "../core";
import {
  handleEnsureOfficePdf,
  handleGetOfficePdf,
  handleRetryOfficePdf,
} from "./internal/handlers";
import { convertOfficePdfJob } from "./internal/jobs";
import { officePdfServed } from "./internal/state";

export default {
  description:
    "Office files converted to PDF on this computer, for the file viewer's Slides preview: the page uploads a deck it holds (POST /api/file-viewer/office/:key, keyed by the sha256 of its bytes, checked), the serial file-viewer-office.convert-pdf job runs LibreOffice confined (no network, reads only its own app and a fresh work folder with a fresh profile, 5-minute bound) and keeps the PDF in a host-wide cache, served immutable at GET /api/file-viewer/office/:key. The file-viewer.office-pdf live value derives each deck's state from that cache folder (unsupported / needs-setup / missing / converting / ready / failed), pushed on every change and when a LibreOffice install settles; the shared cache sweep (infra/paths/cache-sweep) keeps the cache within 30 days unused and 1 GB, as its data dir declares. Lists the libreoffice-downloads download service (where the pinned LibreOffice comes from) in the external-service catalogue.",
  httpRoutes: {
    [ensureOfficePdf.route]: handleEnsureOfficePdf,
    [retryOfficePdf.route]: handleRetryOfficePdf,
    [getOfficePdf.route]: handleGetOfficePdf,
  },
  contributions: [
    ...officePdfServed.declare,
    ExternalService(libreOfficeDownloadsService),
  ],
  register: [convertOfficePdfJob],
} satisfies MachinePluginDefinition;
