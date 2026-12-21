import {
  existsSync,
  readFileSync,
} from "@plugins/packages/plugins/timed-fs/core";
import { dirname, join } from "node:path";

/**
 * Whether the package.json nearest above `dir` (the one a package manager
 * runs scripts from) declares a script named `name`. False when no
 * package.json is found up to the filesystem root.
 */
export function nearestPackageHasScriptSync(
  dir: string,
  name: string,
): boolean {
  for (let cur = dir; ; cur = dirname(cur)) {
    const file = join(cur, "package.json");
    if (existsSync(file)) {
      const manifest = JSON.parse(readFileSync(file, "utf8")) as {
        scripts?: Record<string, unknown>;
      };
      return typeof manifest.scripts?.[name] === "string";
    }
    if (dirname(cur) === cur) return false;
  }
}
