# Pemisahan data antarproject

| Yang diperiksa | Cara | Hasil |
|---|---|---|
| Materi project A tidak terlihat di B | Browser, TEST-03 | Lolos |
| Harga A dan B tidak tertukar di WhatsApp | Browser, TEST-04, Ollama asli dan tiruan | Lolos |
| Sesi WhatsApp tetap di project asal saat dasbor pindah project | Browser, TEST-11b | Lihat TEST-REPORT.md |
| Slot jadwal tidak berpindah project | Browser, TEST-12b | Lolos |
| Jeda satu project tidak menyentuh project lain | Browser, TEST-12c | Lolos |
| Akun sosial yang dipakai dua project diperingatkan | Browser, TEST-12a | Lolos |
| Project diarsipkan tidak menjalankan slotnya | Browser, TEST-13b | Lolos |
| Impor project tidak mengubah project lain | Browser, TEST-14 | Lolos |
| Anggaran, pengaturan, antrean, penguncian akun per project | Unit test (`tests/projects`, `tests/publishing/projects.test.ts`, `tests/ai/projects.test.ts`) | Lolos |

Yang sengaja dibagi antarproject: penyedia AI dan API key, daftar model, tema dan bahasa, batas biaya harian gabungan, serta jeda posting pada akun sosial yang sama.
