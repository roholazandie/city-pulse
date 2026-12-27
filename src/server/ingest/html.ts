const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };

export function decode(s: string): string {
  return s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      const valid = Number.isInteger(code) && code >= 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff);
      return valid ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/**
 * Flattens a page to plain text lines. Links become short ids (`text [L12]`, url in
 * `links[12]`) so the model can cite event pages without spending tokens on URLs.
 * Deliberately structure-agnostic: no selectors to break when the site changes.
 */
export function htmlToText(html: string, baseUrl: string): { text: string; links: string[] } {
  let s = html
    .replace(/<(script|style|noscript|svg|head|iframe|template)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "");
  const links: string[] = [];
  const seen = new Map<string, number>();
  s = s.replace(/<a\b[^>]*href="([^"#][^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, inner: string) => {
    const text = inner.replace(/<[^>]+>/g, " ").trim();
    if (text.length < 3) return ` ${text} `;
    // Only web links, judged after decoding and resolving ("&#106;avascript:" and " javascript:"
    // are javascript: links too; so are data:, mailto: and the rest).
    let abs: string;
    try {
      const u = new URL(decode(href).trim(), baseUrl);
      if (u.protocol !== "http:" && u.protocol !== "https:") return ` ${text} `;
      abs = u.toString();
    } catch {
      return ` ${text} `;
    }
    // Listings often link the same event several times (image, title, hidden microdata).
    const key = abs.replace(/^https?:\/\//, "");
    if (seen.has(key)) return ` ${text} `;
    seen.set(key, links.push(abs) - 1);
    return ` ${text} [L${links.length - 1}] `;
  });
  s = s
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article|li|h[1-6])\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  const lines: string[] = [];
  for (const raw of decode(s).split("\n")) {
    const line = raw.replace(/\s+/g, " ").trim();
    if (line && line !== lines[lines.length - 1]) lines.push(line);
  }
  return { text: lines.join("\n"), links };
}

type Json = Record<string, unknown>;

/** schema.org Event objects from JSON-LD, flattened to one line each. */
export function jsonLdEvents(html: string): string[] {
  const out: string[] = [];
  const visit = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!node || typeof node !== "object") return;
    const n = node as Json;
    if (n["@graph"]) visit(n["@graph"]);
    if (n.itemListElement) visit(n.itemListElement);
    if (n.item) visit(n.item);
    if (String(n["@type"] ?? "").includes("Event")) out.push(eventLine(n));
  };
  for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      visit(JSON.parse(m[1]));
    } catch {}
  }
  return out;
}

function eventLine(e: Json): string {
  const loc = (Array.isArray(e.location) ? e.location[0] : e.location) as Json | undefined;
  const addr = loc?.address as Json | string | undefined;
  const address =
    typeof addr === "string" ? addr : addr ? [addr.streetAddress, addr.addressLocality].filter(Boolean).join(", ") : "";
  const offers = (Array.isArray(e.offers) ? e.offers[0] : e.offers) as Json | undefined;
  const price = offers?.price ?? offers?.lowPrice;
  const desc = typeof e.description === "string" ? e.description.slice(0, 160) : "";
  return [e.name, e.startDate, e.endDate, loc?.name, address, e.url, price != null ? `price ${price}` : "", desc]
    .map((v) => (v == null ? "" : String(v).replace(/\s+/g, " ")))
    .join(" | ");
}

export function chunk(text: string, size: number): string[] {
  const out: string[] = [];
  let cur = "";
  for (const line of text.split("\n")) {
    if (cur.length + line.length > size && cur) {
      out.push(cur);
      cur = "";
    }
    cur += line + "\n";
  }
  if (cur.trim()) out.push(cur);
  return out;
}
