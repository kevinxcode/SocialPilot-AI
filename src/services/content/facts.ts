export const CURRENCY = /(rp\.?|idr|usd|\$)\s?(\d[\d.,]*)\s*(juta|jt|ribu|rb|k)?\b/gi;
const PERCENT = /(\d+(?:[.,]\d+)?)\s?%/g;
const NUMBER = /\d+(?:[.,]\d+)*/g;

function toNumber(raw: string, hasMultiplier: boolean): number {
  if (hasMultiplier) return Number(raw.replace(/\./g, '').replace(',', '.'));
  return Number(raw.replace(/[.,]/g, ''));
}

/** Normalised factual tokens: `rp99000`, `usd5`, `50%`, `3`. */
export function extractFacts(text: string): Set<string> {
  const out = new Set<string>();
  let rest = text.replace(CURRENCY, (_m, cur: string, num: string, mult?: string) => {
    const m = mult?.toLowerCase();
    const factor = m === 'juta' || m === 'jt' ? 1e6 : m === 'ribu' || m === 'rb' || m === 'k' ? 1e3 : 1;
    const value = Math.round(toNumber(num.replace(/[.,]$/, ''), !!m) * factor);
    const prefix = /usd|\$/i.test(cur) ? 'usd' : 'rp';
    if (Number.isFinite(value)) out.add(`${prefix}${value}`);
    return ' ';
  });
  rest = rest.replace(PERCENT, (_m, n: string) => {
    out.add(`${n.replace(',', '.')}%`);
    return ' ';
  });
  for (const m of rest.match(NUMBER) ?? []) out.add(m.replace(/[.,]$/, ''));
  return out;
}
