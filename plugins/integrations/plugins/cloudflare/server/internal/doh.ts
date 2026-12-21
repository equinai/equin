import { z } from "zod";
import { awakeTimeoutSignal } from "@plugins/packages/plugins/deadline/core";
import type { MxRecord } from "../../core";
import { cloudflareDnsService } from "./service";

/**
 * DNS read over HTTPS (Cloudflare's public resolver, the JSON API), through
 * the `cloudflare-dns` service's client: `server/` code runs on every host,
 * the browser included, so it asks DNS through `fetch` rather than the
 * platform resolver. A public answer about a public domain — nothing private
 * is sent. The one DoH reader: the site mail check (MX, SPF) and Mail's BIMI
 * lookups both read through it.
 */
const DOH_URL = "https://cloudflare-dns.com/dns-query";

const DohAnswerSchema = z.object({
  Status: z.number().int(),
  Answer: z
    .array(z.object({ type: z.number().int(), data: z.string() }))
    .optional(),
});

/** DNS RCODEs: 0 NOERROR, 3 NXDOMAIN (no such name — no records). */
const NOERROR = 0;
const NXDOMAIN = 3;
const TYPE = { MX: 15, TXT: 16 } as const;

async function query(name: string, type: keyof typeof TYPE): Promise<string[]> {
  const url = `${DOH_URL}?name=${encodeURIComponent(name)}&type=${type}`;
  const res = await cloudflareDnsService.fetch(
    new Request(url, {
      headers: { accept: "application/dns-json" },
      signal: awakeTimeoutSignal(10_000),
    }),
  );
  if (!res.ok)
    throw new Error(
      `DNS over HTTPS answered ${res.status} for ${type} ${name}`,
    );
  const body = DohAnswerSchema.parse(await res.json());
  if (body.Status === NXDOMAIN) return [];
  if (body.Status !== NOERROR) {
    throw new Error(`DNS answered RCODE ${body.Status} for ${type} ${name}`);
  }
  return (body.Answer ?? [])
    .filter((a) => a.type === TYPE[type])
    .map((a) => a.data);
}

/** `10 route1.mx.cloudflare.net.` → its priority and host. */
export function parseMx(data: string): MxRecord {
  const [priority, exchange] = data.trim().split(/\s+/);
  const p = Number(priority);
  if (!Number.isInteger(p) || exchange === undefined) {
    throw new Error(`an MX answer of an unknown shape: ${data}`);
  }
  return { priority: p, exchange };
}

/** `"v=spf1 include:a" " ~all"` → its chunks, unquoted. */
export function parseTxt(data: string): string[] {
  const chunks = [...data.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) =>
    m[1]!.replace(/\\(.)/g, "$1"),
  );
  return chunks.length > 0 ? chunks : [data];
}

/** Every MX record of `domain`; none when the name does not exist. */
export async function resolveMxOverHttps(domain: string): Promise<MxRecord[]> {
  return (await query(domain, "MX")).map(parseMx);
}

/** Every TXT record at `name`, each as its unquoted chunks; none when the name does not exist. */
export async function resolveTxtOverHttps(domain: string): Promise<string[][]> {
  return (await query(domain, "TXT")).map(parseTxt);
}
