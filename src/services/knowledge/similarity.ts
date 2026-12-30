/** Words that carry meaning (3+ letters or digits), lower-cased. */
export function terms(text: string): Set<string> {
  return new Set(text.normalize('NFKC').toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? []);
}

/** 0-1 word overlap (Dice). Fallback when no embedding model is available. */
export function lexicalSimilarity(a: string, b: string): number {
  const x = terms(a);
  const y = terms(b);
  if (!x.size || !y.size) return 0;
  let shared = 0;
  for (const t of x) if (y.has(t)) shared++;
  return (2 * shared) / (x.size + y.size);
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/** 53-bit text hash (cyrb53). Synchronous, so it can be used inside a Dexie transaction; not for security. */
export function textHash(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** Splits at a paragraph, else a sentence, else a word; only a text without any space is cut at exactly `max`. */
export function chunkText(text: string, max = 1200): string[] {
  const out: string[] = [];
  let rest = text.replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').trim();
  while (rest.length > max) {
    const head = rest.slice(0, max + 1);
    const sentence = Math.max(...['. ', '! ', '? ', '\n'].map((s) => head.lastIndexOf(s) + 1));
    const cut = [head.lastIndexOf('\n\n'), sentence, head.lastIndexOf(' ')].find((n) => n > max / 2) ?? max;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}
