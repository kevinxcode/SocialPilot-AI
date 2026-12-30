// Menyusun docs/qa/TEST-REPORT.md dari berkas bukti: node scripts/qa-report.mjs
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
const dir = 'docs/qa/evidence';
const META = {
  core: ['Project, produk, materi', 'Extension asli, website cuciqu.com asli', 'core.mjs'],
  automation: ['Jadwal, antrean, migrasi', 'Extension asli, media sosial diblokir', 'automation.mjs'],
  visual: ['Tampilan', 'Extension asli, data contoh', 'visual.mjs'],
  'whatsapp-simulasi': ['WhatsApp, AI tiruan', 'Extension asli, halaman WhatsApp tiruan, AI tiruan', 'whatsapp.mjs'],
  'whatsapp-ollama': ['WhatsApp, Ollama asli', 'Extension asli, halaman WhatsApp tiruan, Ollama asli', 'whatsapp.mjs'],
  ai: ['Riset dan konten', 'Extension asli, website dan Ollama asli', 'ai.mjs'],
};
const SHOTS = { 'TEST-01': 'test01-project-manager', 'TEST-02': 'test02-product-manager', 'TEST-05': 'test05-pilih-semua', 'TEST-07c': 'test07-jadwal', 'TEST-09': 'test09-riset', 'TEST-08-JUMLAH': 'test08-studio', 'TEST-10': 'test10-copilot-390', 'TEST-11a': 'test11-autopilot-390', 'TEST-12a': 'test12-konflik-akun', 'TEST-12b': 'test12-automation-manager', MIGRASI: 'migrasi-worker-lama' };
const cell = (v) => (typeof v === 'string' ? v : JSON.stringify(v)).replace(/\u001b\[\d*m/g, '').replace(/[|\n]+/g, ' ').slice(0, 220);
const runs = readdirSync(dir).filter((f) => f.startsWith('e2e-')).map((f) => JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')) && { f, ...JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')) });
const list = (r) => Object.values(r).find(Array.isArray);
const count = (r, s) => list(r).filter((x) => x.status === s).length;
const key = (r) => (r.group.startsWith('ai-') ? 'ai' : r.group);
const name = (r) => (/Chrome|159\./.test(r.browser) ? r.browser.replace(/^(\d)/, 'Google Chrome $1') : r.browser.replace(/^(\d)/, 'Chromium $1'));
const when = (r) => new Date(r.at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' });
let md = `# Laporan uji browser

Dibuat dari \`docs/qa/evidence/\` dengan \`node scripts/qa-report.mjs\`. Semua uji memakai extension hasil build di profil sementara, Windows 11. Tidak ada postingan yang terbit atau pesan yang terkirim ke orang sungguhan.

| Kelompok | Browser | Lingkungan | Lolos | Gagal | Terhalang |
|---|---|---|---|---|---|
${runs.map((r) => `| ${META[key(r)][0]}${r.model ? ` (${r.model})` : ''} | ${name(r)} | ${META[key(r)][1]} | ${count(r, 'PASS')} | ${count(r, 'FAIL')} | ${count(r, 'BLOCKED')} |`).join('\n')}

Langkah tiap uji ada di \`tests/e2e/\`. Harapannya ada di kolom Uji; kolom Hasil berisi keluaran nyata.
`;
for (const r of runs) {
  md += `\n## ${META[key(r)][0]}${r.model ? `, ${r.model}` : ''}, ${name(r)}\n\n${when(r)} WIB. Langkah: \`tests/e2e/${META[key(r)][2]}\`. Bukti: \`evidence/${r.f}\`.\n\n| ID | Uji | Status | Hasil | Gambar |\n|---|---|---|---|---|\n`;
  for (const x of list(r)) { const s = SHOTS[x.id]; md += `| ${x.id} | ${cell(x.name)} | ${x.status} | ${cell(x.actual)} | ${s && existsSync(`docs/qa/screenshots/${s}.png`) ? `[lihat](screenshots/${s}.png)` : ''} |\n`; }
}
const extra = 'docs/qa/bug-dan-uji-ulang.md';
if (existsSync(extra)) md += '\n' + readFileSync(extra, 'utf8');
writeFileSync('docs/qa/TEST-REPORT.md', md);
console.log(runs.map((r) => `${r.f} ${count(r, 'PASS')}/${list(r).length}`).join('\n'));
