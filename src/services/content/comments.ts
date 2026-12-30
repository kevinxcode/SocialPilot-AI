import { z } from 'zod';

/** Only navigate to a concrete Threads post selected from the crawler results. */
export function canonicalThreadUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.username || u.password || u.port || !/^(www\.)?threads\.(com|net)$/.test(u.hostname)) return null;
    const m = u.pathname.match(/^\/@([\w.]+)\/post\/([\w-]+)\/?$/);
    return m ? `https://www.threads.com/@${m[1].toLowerCase()}/post/${m[2]}` : null;
  } catch {
    return null;
  }
}

const decisionSchema = (minConfidence: number) =>
  z.object({
    relevant: z.literal(true),
    confidence: z.number().min(minConfidence).max(1),
    comment: z.string().trim().min(15).max(400),
  });

/** The JSON object in a model reply, tolerating <think> blocks, code fences and text around it. */
function jsonPart(raw: string): string {
  const t = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/```(?:json)?/g, '');
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  return a >= 0 && b > a ? t.slice(a, b + 1) : t.trim();
}

/** `minConfidence`: 0.9 for automatic comments; lower for "Comment now", where the user picked the search. */
export function parseCommentDecision(raw: string, minConfidence = 0.9): string | null {
  try {
    const parsed = decisionSchema(minConfidence).safeParse(JSON.parse(jsonPart(raw)));
    if (!parsed.success) return null;
    const text = parsed.data.comment;
    if (/https?:|www\.|[@#]|<[^>]+>/i.test(text)) return null;
    return text;
  } catch {
    return null;
  }
}
