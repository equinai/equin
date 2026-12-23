// Builds web/internal/capitals.json and web/internal/flags.json, by country, from
// country-table.json (this folder: each atlas country's ISO code, and its
// capital with its longitude and latitude, edited by hand) and the flags of the npm package svg-country-flags (public
// domain, true proportions), unpacked by hand:
//
//   npm pack svg-country-flags && tar xzf svg-country-flags-*.tgz
//   ./equin run plugins/map/plugins/world-atlas/scripts/build-facts.ts package
import { join } from "node:path";
import { readFile } from "@plugins/packages/plugins/timed-fs/core";
import type { Capital } from "../shared/capital";
import tableJson from "./country-table.json";

// JSON's inferred type has no tuples.
const table = tableJson as unknown as Record<
  string,
  { readonly iso: string | null; readonly capital: Capital | null }
>;
const PLUGIN = join(import.meta.dir, "..");
/** A flag drawn in fewer bytes than this stays an SVG; a coat of arms becomes a 250px picture. */
const SVG_BYTES_MAX = 2500;

const dir = process.argv[2];
if (dir === undefined)
  throw new Error("usage: build-facts.ts <svg-country-flags-dir>");

async function flagOf(iso: string): Promise<string> {
  const svg = await readFile(join(dir!, "svg", `${iso}.svg`));
  const [bytes, type] =
    svg.length < SVG_BYTES_MAX
      ? [svg, "image/svg+xml"]
      : [await readFile(join(dir!, "png250px", `${iso}.png`)), "image/png"];
  return `data:${type};base64,${bytes.toString("base64")}`;
}

const capitals: Record<string, Capital | null> = {};
const flags: Record<string, string | null> = {};
for (const [name, { iso, capital }] of Object.entries(table)) {
  capitals[name] = capital;
  flags[name] = iso === null ? null : await flagOf(iso);
}
for (const [file, data] of Object.entries({ capitals, flags })) {
  const json = JSON.stringify(data) + "\n";
  await Bun.write(join(PLUGIN, `web/internal/${file}.json`), json);
  console.log(
    file,
    Object.keys(data).length,
    Math.round(json.length / 1000),
    "KB",
  );
}
