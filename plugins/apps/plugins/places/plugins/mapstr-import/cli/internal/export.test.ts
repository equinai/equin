import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseMapstrExport, readMapstrExport } from "./export";

// Real-shaped rows (from a Mapstr export): a multi-line comment, a repeated
// tag, an accented tag, a curly apostrophe.
const CSV = [
  "date,name,address,icon,userComment,rating,tags,photos",
  `"2026-09-19T17:50:54.755Z","Buvette - Cantine de l'Académie du Climat","2 Pl. Baudoyer Paris 75004","cafe","Fait avec PA. Cours intérieur.","","Food/Snacks#.Done#Extérieur#To Try",""`,
  `"2026-03-14T12:41:17.986Z","CHEZ POM’","216 Rue Saint-Maur, 75010 Paris, France","restaurant","Cafe/Restaurant Bio `,
  `Comedy club 1er mercredi","","Food/Restaurant#.Done#To Try#To Try",""`,
  "",
].join("\n");

const GEOJSON = JSON.stringify({
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [2.355872, 48.85633] },
      properties: { name: "Buvette - Cantine de l'Académie du Climat" },
    },
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [2.3706528, 48.8735208] },
      properties: { name: "CHEZ POM’", tags: [{ name: "Food/Restaurant" }] },
    },
  ],
});

test("joins the CSV and GeoJSON rows", () => {
  expect(parseMapstrExport(CSV, GEOJSON)).toEqual([
    {
      index: 0,
      name: "Buvette - Cantine de l'Académie du Climat",
      address: "2 Pl. Baudoyer Paris 75004",
      lat: 48.85633,
      lng: 2.355872,
      date: "2026-09-19T17:50:54.755Z",
      note: "Fait avec PA. Cours intérieur.",
      tags: ["Food/Snacks", ".Done", "Extérieur", "To Try"],
    },
    {
      index: 1,
      name: "CHEZ POM’",
      address: "216 Rue Saint-Maur, 75010 Paris, France",
      lat: 48.8735208,
      lng: 2.3706528,
      date: "2026-03-14T12:41:17.986Z",
      note: "Cafe/Restaurant Bio \nComedy club 1er mercredi",
      tags: ["Food/Restaurant", ".Done", "To Try"],
    },
  ]);
});

test("files from two exports refuse to join", () => {
  const swapped = GEOJSON.replace('"CHEZ POM’"', '"Other"');
  expect(() => parseMapstrExport(CSV, swapped)).toThrow(/says "CHEZ POM’"/);
  const short = JSON.stringify({
    type: "FeatureCollection",
    features: JSON.parse(GEOJSON).features.slice(1),
  });
  expect(() => parseMapstrExport(CSV, short)).toThrow(/2 places but/);
  expect(() =>
    parseMapstrExport(CSV.replace("date,", "when,"), GEOJSON),
  ).toThrow(/header/);
});

/** A zip of `files`, deflated, the way Mapstr ships its export. */
function zip(files: Record<string, string>): Promise<Uint8Array> {
  return new Bun.Archive(files, { format: "zip" }).bytes();
}

test("a file that is not a zip is refused", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mapstr-"));
  writeFileSync(join(dir, "mapstr.zip"), new Uint8Array(100));
  await expect(readMapstrExport(join(dir, "mapstr.zip"))).rejects.toThrow();
});

test("reads the export from its zip or its folder, with the CSV's hash", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mapstr-"));
  writeFileSync(
    join(dir, "mapstr.zip"),
    await zip({ "mapstr.csv": CSV, "mapstr.geojson": GEOJSON }),
  );
  writeFileSync(join(dir, "mapstr.csv"), CSV);
  writeFileSync(join(dir, "mapstr.geojson"), GEOJSON);
  const fromZip = await readMapstrExport(join(dir, "mapstr.zip"));
  const fromDir = await readMapstrExport(dir);
  expect(fromZip).toEqual(fromDir);
  expect(fromZip.places).toHaveLength(2);
  expect(fromZip.csvSha256).toMatch(/^[0-9a-f]{64}$/);
});
