/** Matching helpers for merging listings of the same event across sources and runs. */

const STOPWORDS = new Set("the a an at in of and with for on to by from live presents featuring feat ft vs".split(" "));

/**
 * Lowercased significant words of a title, minus filler and years, accents folded ("Björk"
 * → bjork) and any script kept ("春节庙会"). Never empty for a non-empty title: a title of only
 * filler ("Live!") keeps its words, and one of only symbols is its own token, so two different
 * such events never look alike, or end up with the same id.
 */
export function titleTokens(title: string): Set<string> {
  const words = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^\p{L}\p{N} ]+/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  const significant = words.filter((t) => t.length > 1 && !STOPWORDS.has(t) && !/^20\d\d$/.test(t));
  if (significant.length) return new Set(significant);
  if (words.length) return new Set(words);
  const raw = title.trim().toLowerCase();
  return new Set(raw ? [raw] : []);
}

/** Same event if most words overlap, or one title's words all appear in the other (3+ words). */
export function similar(a: Set<string>, b: Set<string>): boolean {
  let both = 0;
  for (const t of a) if (b.has(t)) both++;
  const union = a.size + b.size - both;
  const small = Math.min(a.size, b.size);
  return (union > 0 && both / union >= 0.6) || (small >= 3 && both === small);
}

/** A listing page counts as unchanged when only a few of its event links differ (rotating promos). */
export function nearlySame(prev: string[] | null, next: string[]): boolean {
  if (!prev || prev.length < 20 || next.length < 20) return false;
  const before = new Set(prev);
  const changed = next.filter((l) => !before.has(l)).length + prev.length - next.filter((l) => before.has(l)).length;
  return changed <= Math.max(3, prev.length * 0.02);
}
