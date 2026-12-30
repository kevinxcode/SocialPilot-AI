import { db } from '@/services/storage/db';
import type { Lesson } from '@/services/knowledge/store';
import { approveKnowledge, deleteKnowledge, reviseKnowledge } from '@/services/knowledge/store';
import { fetchPage, parsePage, requestAccess, splitLessons } from '@/services/knowledge/website';
import { TRAINING_PREFIX } from '@/services/knowledge/rows';

export { TRAINING_LIMIT, type Lesson } from '@/services/knowledge/store';
export { splitLessons };

/** Title and text of the visible sections of the CuciQu home page. Other sites: parsePage. */
export function parseCuciqu(html: string): Lesson[] {
  return parsePage(html, 'https://cuciqu.com/').lessons.map(({ title, content }) => ({ title, content }));
}

/** One page of the project's own website. Must be called directly in the click handler (permission question). */
export async function importWebsite(url: string): Promise<Lesson[]> {
  if (!await requestAccess([url])) throw new Error('permission');
  const page = parsePage(await fetchPage(url, { accept: /text\/html|xhtml/i, typed: [new URL(url).host] }), url);
  if (page.thin && !page.lessons.length) throw new Error('thin');
  return page.lessons;
}

/** Markdown headings start a new subject. */
function textLessons(name: string, text: string): Lesson[] {
  if (!/\.md$/i.test(name)) return splitLessons(name, text, { sourceType: 'file' });
  return text.split(/^(?=#{1,6}\s)/m).flatMap((part) => {
    const [, heading, body] = part.match(/^#{1,6}\s+(.+?)\s*#*\s*(?:\n([\s\S]*))?$/) ?? [undefined, '', part];
    return splitLessons(heading ? `${name} · ${heading}` : name, body ?? '', { sourceType: 'file' });
  });
}

export async function readLessons(file: File): Promise<Lesson[]> {
  if (file.size > 10 * 1024 * 1024) throw new Error('size');
  if (/\.(txt|md)$/i.test(file.name)) {
    if (file.size > 250_000) throw new Error('size');
    return textLessons(file.name, (await file.text()).replace(/\r\n?/g, '\n'));
  }
  if (!/\.pdf$/i.test(file.name)) throw new Error('format');
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({ data: await file.arrayBuffer(), useWasm: false });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 100) throw new Error('size');
    const lessons: Lesson[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const text = await page.getTextContent();
      lessons.push(...splitLessons(file.name + ' · ' + n, text.items.map((item) => 'str' in item ? item.str : '').join(' '), { sourceType: 'file' }));
      page.cleanup();
      if (lessons.length > 500) throw new Error('size');
    }
    return lessons;
  } finally { await task.destroy(); }
}

export function trainingEntries(brandId: string) {
  return db.knowledge.where('brandId').equals(brandId).filter((k) => k.id.startsWith(TRAINING_PREFIX)).reverse().sortBy('createdAt');
}

/** Saves to the project level; the training center uses approveKnowledge to choose a product or category. */
export async function approveLessons(brandId: string, lessons: Lesson[]): Promise<number> {
  return (await approveKnowledge(brandId, lessons)).saved;
}

/** Changes an entry (the old text stays in its history) or, without a replacement, deletes it. */
export async function reviseLesson(brandId: string, id: string, replacement?: Lesson): Promise<void> {
  if (replacement) await reviseKnowledge(brandId, id, { title: replacement.title, content: replacement.content });
  else await deleteKnowledge(brandId, [id]);
}
