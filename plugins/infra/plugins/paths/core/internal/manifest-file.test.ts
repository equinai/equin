import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { asNamespace } from "@plugins/infra/plugins/namespace/core";
import {
  writeDataDirsManifest,
  parseManifest,
  recordInDataDirsManifest,
  recordInDataDirsManifestSync,
  writeDataDirsManifestSync,
} from "./manifest-file";
import { worktreeArtifacts } from "./paths";
import { throwawayDataRootForFile } from "../testing";

// The writers below write under the data root: a throwaway one.
throwawayDataRootForFile("manifest-file-test");

function read(ns: ReturnType<typeof asNamespace>) {
  const parsed = parseManifest(
    readFileSync(worktreeArtifacts.dataDirs(ns), "utf8"),
  );
  if (typeof parsed === "string") throw new Error(parsed);
  return parsed;
}

test("recording adds the declaration and keeps what the manifest already lists", () => {
  const ns = asNamespace("att-1700000000-recordx");
  writeDataDirsManifestSync(ns, {
    keys: ["state/built-only"],
    rootEntries: ["legacy-a"],
    logClaims: [],
  });
  recordInDataDirsManifestSync(ns, {
    key: "cache/source-only",
    rootEntry: undefined,
    logClaims: ["cache/source-only:*.log"],
  });
  const m = read(ns);
  expect(m.keys).toEqual(["cache/source-only", "state/built-only"]);
  expect(m.rootEntries).toEqual(["legacy-a"]);
  expect(m.logClaims).toEqual(["cache/source-only:*.log"]);
});

test("with no manifest yet, recording writes one naming the declaration", () => {
  const ns = asNamespace("att-1700000000-recordy");
  recordInDataDirsManifestSync(ns, {
    key: "cache/x",
    rootEntry: "old-x",
    logClaims: [],
  });
  const m = read(ns);
  expect(m.keys).toEqual(["cache/x"]);
  expect(m.rootEntries).toEqual(["old-x"]);
});

test("records made at once in one process all land, beside a full publication", async () => {
  const ns = asNamespace("att-1700000000-recordz");
  const keys = Array.from(
    { length: 12 },
    (_, i) => `cache/k${String(i).padStart(2, "0")}`,
  );
  await Promise.all([
    ...keys.map((key) =>
      recordInDataDirsManifest(ns, {
        key,
        rootEntry: undefined,
        logClaims: [],
      }),
    ),
    writeDataDirsManifest(ns, {
      keys: ["state/booted"],
      rootEntries: [],
      logClaims: [],
    }),
  ]);
  const m = read(ns);
  // Every record after the publication keeps it; those queued before it are
  // replaced by it — the publication is the whole built set, written last.
  expect(m.keys).toContain("state/booted");
  await Promise.all(
    keys.map((key) =>
      recordInDataDirsManifest(ns, {
        key,
        rootEntry: undefined,
        logClaims: [],
      }),
    ),
  );
  expect(read(ns).keys).toEqual([...keys, "state/booted"].sort());
});
