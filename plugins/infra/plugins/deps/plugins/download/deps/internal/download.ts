import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { exists } from "@plugins/packages/plugins/timed-fs/core";
import { join } from "node:path";
import {
  type AppPath,
  joinAppPath,
} from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import type {
  DownloadService,
  ServiceUrl,
} from "@plugins/integrations/plugins/billing/core";
import type {
  DepSource,
  InstallContext,
  Ready,
} from "@plugins/infra/plugins/deps/deps";

/**
 * A download URL on one of a download service's declared hosts:
 * `https://<host>/<path>`. A host the service does not declare has no
 * spelling (and is refused again at module eval, for a cast past the type).
 */
export type DownloadUrl<H extends string> = ServiceUrl<H>;

/** One pinned file: fetched from `url`, kept as `env/<name>` once its sha256 matches. */
export interface DownloadFile<H extends string = string> {
  /** The file's name inside the install's `env/`. A plain name, no `/`. */
  readonly name: string;
  readonly url: DownloadUrl<H>;
  /** Lowercase hex sha256 the downloaded bytes must match. */
  readonly sha256: string;
}

/**
 * Post-processing run inside `env/` once every file is downloaded and checked
 * (decompress, compile a CSV into a lookup table, drop what is no longer
 * needed).
 */
export interface DownloadDerive {
  /**
   * The version of what `run` produces. Part of the identity, so a new
   * derivation is a new install.
   */
  readonly version: string;
  /**
   * The names `run` leaves in `env/`: what the install is made of from then
   * on. Checked right after `run` and on every `isIntact`.
   */
  readonly outputs: readonly string[];
  /** Runs with `ctx.dir` = `env/`, holding the downloaded files. Throws on failure. */
  run(ctx: InstallContext): Promise<void>;
}

/** Pinned files, downloaded and sha256-checked, optionally post-processed. */
export interface DownloadSource extends DepSource<"download"> {
  /** The declared external service every file is downloaded from. */
  readonly service: DownloadService;
  readonly files: readonly DownloadFile[];
  readonly derive?: DownloadDerive;
}

const MINUTE = 60_000;
const SHA256 = /^[0-9a-f]{64}$/;
const NAME = /^[A-Za-z0-9._-]+$/;

async function sha256OfFile(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path))
    hash.update(chunk as Buffer);
  return hash.digest("hex");
}

/**
 * The installer kind for pinned files.
 *
 * - **Where from**: `service`, a download service declared in the external
 *   service catalogue (`declareDownloadService`, integrations/billing core —
 *   branded, so no look-alike object stands in for one). Every file's `url`
 *   is typed against its hosts, so a download cannot name a host no service
 *   declares; its owning plugin lists `ExternalService(service)` in a server
 *   or machine barrel (`download:services-listed` holds it).
 *
 * - **Identity**: every file's url and sha256, plus `derive.version`. Moving a
 *   pin (a new month of a dataset, a new commit) is a new identity, so a new
 *   install next to the old one.
 * - **Install**: each file is fetched with `curl` into `env/<name>.part` (its
 *   progress meter lands in the install log), its sha256 checked, then renamed
 *   to `env/<name>`. A mismatch throws — a pinned file that changed is never
 *   something to work around — and the engine records the failure, so the
 *   dependency never reads as installed. `derive`, if any, then runs in `env/`.
 * - **Staying current**: this kind has no updater. A frozen dataset says
 *   `updates: { none: "<why>" }` on its declaration.
 */
export function download<H extends string>(opts: {
  service: DownloadService<H>;
  files: readonly DownloadFile<NoInfer<H>>[];
  derive?: DownloadDerive;
  /** Longest one file's download may take. Default: 30 minutes. */
  timeoutMs?: number;
  /** See `DepSource.admission`: only for a download too small to be worth a host grant. */
  admission?: { readonly none: string };
}): DownloadSource {
  for (const f of opts.files) {
    const url = URL.parse(f.url);
    if (
      url === null ||
      url.protocol !== "https:" ||
      url.port !== "" ||
      url.username !== "" ||
      !(opts.service.hosts as readonly string[]).includes(url.hostname)
    ) {
      throw new Error(
        `download: ${f.name}'s url ${f.url} is not an https URL on a host service ${opts.service.id} declares (hosts: ${opts.service.hosts.join(", ")})`,
      );
    }
  }
  return pinnedFilesSource(opts);
}

/**
 * The installer behind {@link download}, taking each file's URL as given — so
 * its tests fetch `file://` URLs with no network. Not exported from the
 * barrel: every declaration goes through `download`, which holds each URL to
 * its service's hosts.
 */
export function pinnedFilesSource(opts: {
  service: DownloadService;
  files: readonly { name: string; url: string; sha256: string }[];
  derive?: DownloadDerive;
  timeoutMs?: number;
  admission?: { readonly none: string };
}): DownloadSource {
  const { service, derive } = opts;
  const files = opts.files as readonly DownloadFile[];
  const timeoutMs = opts.timeoutMs ?? 30 * MINUTE;
  validate(files, derive);
  const outputs = derive?.outputs ?? files.map((f) => f.name);

  return {
    kind: "download",
    // For people: the names and where they come from (each full URL is in the identity).
    label: `${files.map((f) => f.name).join(", ")} from ${[
      ...new Set(files.map((f) => new URL(f.url).host || f.url)),
    ].join(", ")} (${service.id})`,
    service,
    files,
    // Every input is the declaration itself (urls, pins), read at module eval.
    identityPaths: [],
    ...(derive === undefined ? {} : { derive }),
    ...(opts.admission === undefined ? {} : { admission: opts.admission }),

    async identityInputs() {
      const inputs: Record<string, string> = {};
      for (const f of files) inputs[`file:${f.name}`] = `${f.url} ${f.sha256}`;
      if (derive !== undefined) inputs.derive = derive.version;
      return inputs;
    },

    async install(ctx) {
      await mkdir(ctx.dir, { recursive: true });
      for (const f of files) {
        const part = join(ctx.dir, `${f.name}.part`);
        await ctx.run(
          [
            "curl",
            "--fail",
            "--location",
            "--retry",
            "3",
            "--retry-delay",
            "2",
            "--connect-timeout",
            "30",
            "--output",
            part,
            f.url,
          ],
          { cwd: ctx.dir, env: { ...process.env }, timeoutMs },
        );
        const actual = await sha256OfFile(part);
        if (actual !== f.sha256) {
          await rm(part, { force: true });
          throw new Error(
            `${f.url} downloaded with sha256 ${actual}, expected the pinned ${f.sha256}`,
          );
        }
        await rename(part, join(ctx.dir, f.name));
        ctx.log(`${f.name}: sha256 matches the pin`);
      }
      if (derive !== undefined) {
        await derive.run(ctx);
        const missing: string[] = [];
        for (const name of derive.outputs) {
          if (!(await exists(join(ctx.dir, name)))) missing.push(name);
        }
        if (missing.length > 0) {
          throw new Error(
            `derive v${derive.version} finished without producing ${missing.join(", ")} in ${ctx.dir}`,
          );
        }
      }
    },

    async isIntact(dir) {
      for (const name of outputs) {
        if (!(await exists(join(dir, name)))) return false;
      }
      return true;
    },
  };
}

function validate(
  files: readonly DownloadFile[],
  derive: DownloadDerive | undefined,
): void {
  if (files.length === 0)
    throw new Error("download: declare at least one file");
  const seen = new Set<string>();
  for (const f of files) {
    if (!NAME.test(f.name)) {
      throw new Error(
        `download: file name ${JSON.stringify(f.name)} must match ${NAME} — it names a file inside env/.`,
      );
    }
    if (seen.has(f.name)) {
      throw new Error(
        `download: file name ${JSON.stringify(f.name)} is declared twice`,
      );
    }
    seen.add(f.name);
    if (!SHA256.test(f.sha256)) {
      throw new Error(
        `download: ${f.name}'s sha256 ${JSON.stringify(f.sha256)} is not 64 lowercase hex characters`,
      );
    }
  }
  if (derive !== undefined) {
    if (derive.outputs.length === 0) {
      throw new Error(
        "download: a derive must name the outputs it leaves in env/",
      );
    }
    for (const name of derive.outputs) {
      if (!NAME.test(name)) {
        throw new Error(
          `download: derive output ${JSON.stringify(name)} must match ${NAME}`,
        );
      }
    }
  }
}

/**
 * The path of one file of an installed download — a downloaded file, or a
 * `derive` output. Throws when the source declares no such name, so a typo is
 * loud rather than a missing-file error later.
 */
export function downloadedFile(
  ready: Ready<DownloadSource>,
  name: string,
): AppPath {
  const source = ready.dep.source;
  const names = source.derive?.outputs ?? source.files.map((f) => f.name);
  if (!names.includes(name)) {
    throw new Error(
      `${ready.dep.id} has no file ${JSON.stringify(name)}; it holds ${names.join(", ")}`,
    );
  }
  return joinAppPath(ready.dir, name);
}
