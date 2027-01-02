import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (name: string) =>
  new Uint8Array(
    readFileSync(join(import.meta.dir, "../internal/fonts", `${name}.otf`)),
  );

/** The font files' bytes, for a test that engraves or measures with them. */
export const readScoreFonts = () => ({
  music: read("leland"),
  text: ["Edwin-Roman", "Edwin-Italic", "Edwin-Bold", "Edwin-BdIta"].map(read),
});
