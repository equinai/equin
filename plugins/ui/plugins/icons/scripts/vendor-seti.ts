#!/usr/bin/env bun
import { joinAppPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
/**
 * Vendors the Seti file-type glyphs (jesseweed/seti-ui, MIT) as an Iconify set.
 *
 * Fetches the commit pinned in `shared/seti.ts` (`SETI_SOURCE`), checks that its
 * license is still MIT, normalizes every `icons/*.svg` to a one-colour glyph
 * (`normalizeSetiSvg`) and writes:
 *
 * - `server/internal/seti/seti.json` — the Iconify JSON the sprite server reads;
 * - `server/internal/seti/LICENSE.txt` — the upstream license, verbatim;
 * - `core/seti-names.generated.ts` — the `SetiName` union `seti()` accepts.
 *
 * To upgrade: change `SETI_SOURCE.commit` and rerun. The `icons:seti-in-sync`
 * check fails until you do.
 *
 * Usage: ./equin run plugins/ui/plugins/icons/scripts/vendor-seti.ts
 */
import { mkdir, writeFile } from "fs/promises";
import { dirname, join } from "path";
import { writeGenerated } from "@plugins/framework/plugins/tooling/plugins/codegen/core";
import { getWorktreeRoot } from "@plugins/infra/plugins/spawn/core";
import {
  SETI_JSON_REL_PATH,
  SETI_LICENSE_REL_PATH,
  SETI_NAMES_REL_PATH,
  SETI_SOURCE,
  buildSetiSet,
  renderSetiNames,
} from "../shared";

const MIT_GRANT =
  "Permission is hereby granted, free of charge, to any person obtaining";

const root = await getWorktreeRoot();
const url = `https://codeload.github.com/${SETI_SOURCE.repo}/tar.gz/${SETI_SOURCE.commit}`;
const res = await fetch(url);
if (!res.ok) throw new Error(`[seti] GET ${url} → ${res.status}`);
// Read in memory (Bun.Archive): the tarball's one top folder is
// `<repo>-<commit>/`, so each path drops its first segment.
const members = await new Bun.Archive(await res.bytes()).files([
  "*/LICENSE.md",
  "*/icons/*.svg",
]);
const files = new Map<string, File>();
for (const [path, file] of members) {
  files.set(path.slice(path.indexOf("/") + 1), file);
}

const licenseFile = files.get("LICENSE.md");
if (licenseFile === undefined) {
  throw new Error(`[seti] ${url} holds no LICENSE.md at its root`);
}
const license = await licenseFile.text();
if (!license.includes(MIT_GRANT)) {
  throw new Error(
    `[seti] ${SETI_SOURCE.repo}@${SETI_SOURCE.commit} is no longer MIT-licensed — review before vendoring`,
  );
}

const icons = new Map<string, string>();
for (const [path, file] of [...files].sort(([x], [y]) =>
  x < y ? -1 : x > y ? 1 : 0,
)) {
  if (!path.startsWith("icons/") || !path.endsWith(".svg")) continue;
  icons.set(path.slice("icons/".length, -4), await file.text());
}
const set = buildSetiSet(icons);

const jsonPath = joinAppPath(root, SETI_JSON_REL_PATH);
await mkdir(dirname(jsonPath), { recursive: true });
await writeFile(jsonPath, `${JSON.stringify(set, null, 1)}\n`);
await writeFile(join(root, SETI_LICENSE_REL_PATH), license);
await writeGenerated({
  file: joinAppPath(root, SETI_NAMES_REL_PATH),
  content: renderSetiNames(Object.keys(set.icons)),
});
console.log(
  `Vendored ${icons.size} Seti glyphs from ${SETI_SOURCE.repo}@${SETI_SOURCE.commit}`,
);
