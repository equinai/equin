// Puts the prototype's pieces (proto-1798804415-u92s0x) in this build's library,
// so that each of its scenes is compared on the same music. They state no
// licence, so they are read from the prototype's own files, never from the
// repository, and each gets a fixed id the mapping's links can name.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import {
  agentFetch,
  openDeployDb,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";
import { prototypesDir } from "@plugins/apps/plugins/prototypes/data-dirs";
import type { MappingSeed } from "@plugins/apps/plugins/prototypes/plugins/compare/core";

/** Loaded by path, from the mapping's `seeds`. */
export const e2e = {
  kind: "helper",
  why: "a seed of proto-1798804415-u92s0x.parts.json, which compare-diff loads by path",
} satisfies E2eScript;

const PROTO = join(prototypesDir.path, "proto-1798804415-u92s0x");

type Piece =
  | "minuet"
  | "gymnopedie"
  | "elise"
  | "nocturne"
  | "clair"
  | "campanella"
  | "sampler";

/** The piece each of the mock's states shows, as its scene's link says. */
const PIECE_OF: Readonly<Record<string, Piece>> = {
  start: "elise",
  playing: "elise",
  falling: "clair",
  pages: "nocturne",
  "page-turn": "minuet",
  "side-piano": "minuet",
  "eyes-ahead": "elise",
  "eyes-ahead-card": "elise",
  "black-keys": "clair",
  "hover-note": "minuet",
  "hover-line": "minuet",
  "hover-chord": "gymnopedie",
  "hover-key": "nocturne",
  sampler: "sampler",
  campanella: "campanella",
  plain: "clair",
};

/** The song a piece is seeded as: what the mapping's `goto`s name. */
const songIdOf = (piece: Piece) => `song-1798804415-${piece}`;

/** The MusicXML text inside an `.mxl`: its first file outside META-INF. */
function unzipped(zip: Buffer): string {
  let at = 0;
  while (at + 30 < zip.length && zip.readUInt32LE(at) === 0x04034b50) {
    const method = zip.readUInt16LE(at + 8);
    const size = zip.readUInt32LE(at + 18);
    const nameEnd = at + 30 + zip.readUInt16LE(at + 26);
    const start = nameEnd + zip.readUInt16LE(at + 28);
    const body = zip.subarray(start, start + size);
    if (!zip.toString("utf8", at + 30, nameEnd).startsWith("META-INF"))
      return (method === 8 ? inflateRawSync(body) : body).toString("utf8");
    at = start + size;
  }
  throw new Error("the piece's archive holds no score");
}

/** A piece's document, out of the script the prototype loads it from. */
function readPiece(piece: Piece): string {
  const script = readFileSync(join(PROTO, `score-${piece}.js`), "utf8");
  const held = JSON.parse(
    script.slice(script.indexOf('{"'), script.lastIndexOf("}") + 1),
  ) as { zip?: string; xml?: string };
  if (held.xml !== undefined) return held.xml;
  if (held.zip === undefined) throw new Error(`${piece}: no score in its file`);
  return unzipped(Buffer.from(held.zip, "base64"));
}

async function created(path: string, init: RequestInit): Promise<string> {
  const res = await agentFetch(path, { method: "POST", ...init });
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return ((await res.json()) as { id: string }).id;
}

const seed: MappingSeed = {
  what: "the prototype's piece, as a library song",
  run: async ({ state }) => {
    const piece = PIECE_OF[state];
    if (piece === undefined) throw new Error(`no piece for the state ${state}`);
    const id = songIdOf(piece);
    const db = openDeployDb();
    try {
      const held = await db.query(
        "select 1 from sonata_songs_ext_musicxml where parent_id = $1",
        [id],
      );
      if (held.length > 0) return `${id}, already there`;
      const attachmentId = await created(
        `/api/attachments?filename=${piece}.musicxml&mime=${encodeURIComponent("application/vnd.recordare.musicxml+xml")}`,
        {
          body: readPiece(piece),
          headers: { "content-type": "application/octet-stream" },
        },
      );
      const made = await created("/api/sonata/songs/musicxml", {
        body: JSON.stringify({ attachmentId }),
        headers: { "content-type": "application/json" },
      });
      // The import names a song itself: move it to the id the mapping knows.
      await db.query(
        `insert into sonata_songs (id, title, composer, duration_sec, end_beat, source)
         select $1, title, composer, duration_sec, end_beat, source
         from sonata_songs where id = $2`,
        [id, made],
      );
      await db.query(
        "update sonata_songs_ext_musicxml set parent_id = $1 where parent_id = $2",
        [id, made],
      );
      await db.query(
        "update sonata_songs_attachments set owner_id = $1 where owner_id = $2",
        [id, made],
      );
      await db.query("delete from sonata_songs where id = $1", [made]);
      return id;
    } finally {
      await db.close();
    }
  },
};

export default seed;
