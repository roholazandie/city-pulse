import "server-only";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/**
 * Fetches a page whose address came from outside (a web search, an OpenStreetMap tag
 * anyone can edit): public web hosts only, every redirect hop checked, and a size cap, so
 * a planted link can't make the server read its own network (cloud metadata, internal
 * services) and serve the result back as a place's description.
 */

const MAX_BYTES = 1_500_000;
const MAX_REDIRECTS = 3;

type Lookup = (host: string) => Promise<string[]>;
let resolve: Lookup = async (host) => (await lookup(host, { all: true })).map((a) => a.address);
/** Tests resolve hosts without the network. */
export function setResolverForTests(fn: Lookup) {
  resolve = fn;
}

/** Loopback, private, link-local, carrier-grade NAT, multicast and other non-public addresses. */
export function isPrivateAddress(ip: string): boolean {
  const v4 = ip.startsWith("::ffff:") ? ip.slice(7) : ip;
  if (isIP(v4) === 4) {
    const [a, b] = v4.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  const v6 = ip.toLowerCase();
  return v6 === "::" || v6 === "::1" || /^f[cd]/.test(v6) || /^fe[89ab]/.test(v6) || v6.startsWith("ff");
}

async function publicUrl(raw: string): Promise<URL | null> {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (u.port && u.port !== "80" && u.port !== "443") return null;
  if (u.username || u.password) return null;
  const host = u.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [host] : await resolve(host).catch(() => []);
  if (!addresses.length || addresses.some(isPrivateAddress)) return null;
  return u;
}

/** The page's HTML and final URL, or null when it's not a public HTML page (or too slow). */
export async function fetchPublicHtml(url: string, headers: Record<string, string>, timeoutMs: number): Promise<{ html: string; url: string } | null> {
  const signal = AbortSignal.timeout(timeoutMs);
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const u = await publicUrl(current);
    if (!u) return null;
    const res = await fetch(u, { headers, cache: "no-store", redirect: "manual", signal });
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get("location");
      if (!next) return null;
      current = new URL(next, u).href;
      continue;
    }
    if (!res.ok || !(res.headers.get("content-type") ?? "").includes("html") || !res.body) return null;
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) {
        await reader.cancel();
        break;
      }
      chunks.push(value);
    }
    return { html: new TextDecoder().decode(Buffer.concat(chunks)), url: u.href };
  }
  return null;
}
