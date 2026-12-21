import { afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  asAppPath,
  type AppPath,
} from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import {
  readEnv,
  setEnv,
  unsetEnv,
} from "@plugins/infra/plugins/launcher/plugins/env-names/core";

/**
 * Point this test file's data root at a fresh temp dir (`EQUIN_DIR`, which the
 * child processes it spawns inherit too) until the file's last test is done,
 * then put the previous root back and delete the temp one.
 *
 * Call it at the top of a test file that declares a data dir of its own: such a
 * declaration resolves only under a throwaway root (see `markTestProcessForDataDirs`
 * in `core/internal/data-dir.ts`), so nothing it leaves behind lands in the real
 * `~/.equin`.
 */
export function throwawayDataRootForFile(label: string): AppPath {
  const root = asAppPath(
    mkdtempSync(join(tmpdir(), `equin-data-root-${label}-`)),
  );
  const previous = readEnv("DIR");
  setEnv("DIR", root);
  afterAll(() => {
    if (previous === undefined) unsetEnv("DIR");
    else setEnv("DIR", previous);
    rmSync(root, { recursive: true, force: true });
  });
  return root;
}
