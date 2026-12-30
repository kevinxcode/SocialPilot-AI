# Ringkasan pengujian

| Jenis | Hasil | Arti |
|---|---|---|
| Unit test | 826 lolos, 1 dilewati | Logika, tanpa browser asli. Yang dilewati adalah uji Ollama, dijalankan terpisah |
| Tipe, lint, build | Bersih | |
| Browser, extension asli | Semua lolos, 1 terhalang | Google Chrome 159 dan Chromium 153, profil sementara |
| AI lokal asli | Lolos | qwen3:8b dan qwen3.8:27b |
| Website asli | Lolos | cuciqu.com |
| Akun sosial dan WhatsApp asli | **Belum diuji** | Perlu izin dan akun Anda |

Rincian: [browser](qa/TEST-REPORT.md), [mutu AI](qa/AI-QUALITY-REPORT.md), [WhatsApp](qa/WHATSAPP-TEST-REPORT.md), [pemisahan project](qa/PROJECT-ISOLATION-REPORT.md), [migrasi](qa/MIGRATION-REPORT.md).

## Menjalankan ulang

```bash
npm run typecheck && npm run lint && npm test && npm run build
BROWSER=chrome node tests/e2e/core.mjs
BROWSER=chrome node tests/e2e/visual.mjs
FAKE_AI=1 node tests/e2e/whatsapp.mjs
MODEL=qwen3:8b node tests/e2e/whatsapp.mjs
PART=riset node tests/e2e/ai.mjs
PART=konten node tests/e2e/ai.mjs
OLD_DIST=<folder build lama> node tests/e2e/automation.mjs
LIVE_OLLAMA=qwen3:8b npx vitest run tests/live
node scripts/qa-report.mjs
```
