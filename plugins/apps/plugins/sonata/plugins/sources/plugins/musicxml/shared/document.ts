/**
 * The MusicXML document inside a file: the file itself, or — for the
 * compressed form (`.mxl`) — the score its zip holds. Everything past this
 * point (the content hash, the stored attachment, hydration, covers) works on
 * the document, so one score saved both ways is one song. Pure, works in the
 * browser and on the server.
 */

import {
  isZip,
  readZip,
  ZipReadError,
  type ZipArchive,
} from "@plugins/packages/plugins/unzip/core";
import { MusicXmlParseError } from "./parse";
import { parseXml, type XmlElement } from "./xml";

const CONTAINER = "META-INF/container.xml";

/**
 * Read a MusicXML file's document text. A zip is known by its bytes, not its
 * name. Throws a {@link MusicXmlParseError} for an archive that cannot be read
 * or that names no score.
 */
export async function readMusicXmlFile(bytes: Uint8Array): Promise<string> {
  if (!isZip(bytes)) return new TextDecoder().decode(bytes);
  try {
    const archive = readZip(bytes);
    return new TextDecoder().decode(await archive.read(await scoreIn(archive)));
  } catch (err) {
    if (!(err instanceof ZipReadError)) throw err;
    throw new MusicXmlParseError("mxl", err.message);
  }
}

/** The score's name: the first `<rootfile>` of the archive's container. */
async function scoreIn(archive: ZipArchive): Promise<string> {
  const container = parseXml(
    new TextDecoder().decode(await archive.read(CONTAINER)),
  );
  if (!container.ok)
    throw new MusicXmlParseError("container", container.message);
  const path = firstNamed(container.elements, "rootfile")?.attrs["full-path"];
  if (path === undefined || path === "")
    throw new MusicXmlParseError("container", "names no score");
  return path;
}

function firstNamed(
  elements: readonly XmlElement[],
  name: string,
): XmlElement | undefined {
  for (const el of elements) {
    const found = el.name === name ? el : firstNamed(el.children, name);
    if (found) return found;
  }
  return undefined;
}
