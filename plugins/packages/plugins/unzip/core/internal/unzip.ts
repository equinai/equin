/**
 * The files of a zip held in memory. Portable: byte reads and the platform's
 * own inflate, so the browser and the server read an archive the same way.
 */

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_DIRECTORY = 0x06054b50;
const END_SIZE = 22;
const MAX_COMMENT = 0xffff;
const STORED = 0;
const DEFLATED = 8;
const DEFAULT_MAX_BYTES = 64 * 1024 * 1024;

/** An archive this reader cannot read: the file's fault, said in `message`. */
export class ZipReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ZipReadError";
  }
}

export interface ZipArchive {
  /** The files' names, in the archive's order (folders left out). */
  readonly names: readonly string[];
  /** One file's bytes. Throws a {@link ZipReadError} when it cannot be read. */
  read(name: string, opts?: { maxBytes?: number }): Promise<Uint8Array>;
}

interface Entry {
  encrypted: boolean;
  method: number;
  crc: number;
  packedSize: number;
  size: number;
  headerAt: number;
}

/** Whether `bytes` open as a zip's do — by content, whatever the file is called. */
export function isZip(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && viewOf(bytes).getUint32(0, true) === LOCAL_HEADER;
}

/** List a zip's files. Throws a {@link ZipReadError} when it is not a whole zip. */
export function readZip(bytes: Uint8Array): ZipArchive {
  const view = viewOf(bytes);
  const entries = readDirectory(bytes, view);
  return {
    names: [...entries.keys()],
    async read(name, { maxBytes = DEFAULT_MAX_BYTES } = {}) {
      const entry = entries.get(name);
      if (!entry) throw new ZipReadError(`the archive holds no "${name}"`);
      if (entry.encrypted)
        throw new ZipReadError(`"${name}" is password-protected`);
      const packed = packedBytes(bytes, view, entry, name);
      const data = await unpack(packed, entry.method, maxBytes, name);
      if (data.length !== entry.size || crc32(data) !== entry.crc)
        throw new ZipReadError(`"${name}" is damaged`);
      return data;
    },
  };
}

function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function readDirectory(bytes: Uint8Array, view: DataView): Map<string, Entry> {
  const end = findEnd(bytes, view);
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const entries = new Map<string, Entry>();
  for (let i = 0; i < count; i++) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== CENTRAL_HEADER)
      throw new ZipReadError("the archive is damaged");
    const nameEnd = at + 46 + view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, nameEnd));
    if (!name.endsWith("/")) {
      entries.set(name, {
        encrypted: (view.getUint16(at + 8, true) & 1) === 1,
        method: view.getUint16(at + 10, true),
        crc: view.getUint32(at + 16, true),
        packedSize: view.getUint32(at + 20, true),
        size: view.getUint32(at + 24, true),
        headerAt: view.getUint32(at + 42, true),
      });
    }
    at =
      nameEnd + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return entries;
}

/** Where the end-of-directory record starts: last in the file, but for a comment. */
function findEnd(bytes: Uint8Array, view: DataView): number {
  const first = Math.max(0, bytes.length - END_SIZE - MAX_COMMENT);
  for (let at = bytes.length - END_SIZE; at >= first; at--) {
    if (view.getUint32(at, true) === END_OF_DIRECTORY) return at;
  }
  throw new ZipReadError("not a zip archive, or only part of one");
}

function packedBytes(
  bytes: Uint8Array,
  view: DataView,
  entry: Entry,
  name: string,
): Uint8Array {
  const at = entry.headerAt;
  if (at + 30 <= bytes.length && view.getUint32(at, true) === LOCAL_HEADER) {
    const start =
      at + 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true);
    const end = start + entry.packedSize;
    if (end <= bytes.length) return bytes.subarray(start, end);
  }
  throw new ZipReadError(`"${name}" is damaged`);
}

async function unpack(
  packed: Uint8Array,
  method: number,
  maxBytes: number,
  name: string,
): Promise<Uint8Array> {
  const tooLarge = () =>
    new ZipReadError(`"${name}" is larger than ${maxBytes} bytes`);
  if (method === STORED) {
    if (packed.length > maxBytes) throw tooLarge();
    return packed.slice();
  }
  if (method !== DEFLATED)
    throw new ZipReadError(
      `"${name}" is compressed in a way that is not supported (method ${method})`,
    );
  const reader = new Blob([packed.slice()])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"))
    .getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    let next: { done: false; value: Uint8Array } | { done: true };
    try {
      next = await reader.read();
    } catch (err) {
      // The stream reads memory: it fails on the bytes alone.
      throw new ZipReadError(
        `"${name}" is damaged (${err instanceof Error ? err.message : String(err)})`,
      );
    }
    if (next.done) break;
    size += next.value.length;
    if (size > maxBytes) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks.push(next.value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
