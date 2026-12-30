# Laporan uji browser

Dibuat dari `docs/qa/evidence/` dengan `node scripts/qa-report.mjs`. Semua uji memakai extension hasil build di profil sementara, Windows 11. Tidak ada postingan yang terbit atau pesan yang terkirim ke orang sungguhan.

| Kelompok | Browser | Lingkungan | Lolos | Gagal | Terhalang |
|---|---|---|---|---|---|
| Riset dan konten (qwen3.8:27b) | Google Chrome 159.0.8154.113 | Extension asli, website dan Ollama asli | 6 | 0 | 0 |
| Riset dan konten (qwen3:8b) | Chromium 153.0.8010.12 | Extension asli, website dan Ollama asli | 6 | 0 | 0 |
| Riset dan konten (qwen3:8b) | Google Chrome 159.0.8154.113 | Extension asli, website dan Ollama asli | 2 | 0 | 0 |
| Riset dan konten (qwen3:8b) | Chromium 153.0.8010.12 | Extension asli, website dan Ollama asli | 2 | 0 | 0 |
| Jadwal, antrean, migrasi | Google Chrome 159.0.8154.113 | Extension asli, media sosial diblokir | 10 | 0 | 1 |
| Jadwal, antrean, migrasi | Chromium 153.0.8010.12 | Extension asli, media sosial diblokir | 11 | 0 | 0 |
| Project, produk, materi | Google Chrome 159.0.8154.113 | Extension asli, website cuciqu.com asli | 7 | 0 | 0 |
| Project, produk, materi | Chromium 153.0.8010.12 | Extension asli, website cuciqu.com asli | 7 | 0 | 0 |
| Tampilan | Google Chrome 159.0.8154.113 | Extension asli, data contoh | 11 | 0 | 0 |
| WhatsApp, Ollama asli (qwen3:8b) | Google Chrome 159.0.8154.113 | Extension asli, halaman WhatsApp tiruan, Ollama asli | 10 | 0 | 0 |
| WhatsApp, AI tiruan (AI tiruan (simulasi)) | Google Chrome 159.0.8154.113 | Extension asli, halaman WhatsApp tiruan, AI tiruan | 13 | 0 | 0 |

Langkah tiap uji ada di `tests/e2e/`. Harapannya ada di kolom Uji; kolom Hasil berisi keluaran nyata.

## Riset dan konten, qwen3.8:27b, Google Chrome 159.0.8154.113

25 Des 2026, 02.38 WIB. Langkah: `tests/e2e/ai.mjs`. Bukti: `evidence/e2e-ai-konten-qwen3-8-27b-chrome.json`.

| ID | Uji | Status | Hasil | Gambar |
|---|---|---|---|---|
| TEST-08-problem | Konten Threads: Kas laundry terasa kurang padahal outlet ramai | PASS | 3 tulisan, heap 9 MB, 70 detik |  |
| TEST-08-education | Konten Facebook Page: Menghadapi pelanggan yang mengaku bajunya hilang | PASS | 3 tulisan, heap 11 MB, 38 detik |  |
| TEST-08-soft | Konten Threads: Memantau dua cabang tanpa bolak-balik | PASS | 3 tulisan, heap 12 MB, 31 detik |  |
| TEST-08-promo | Konten Facebook Page: Harga dan masa uji coba CuciQu Pro | PASS | 3 tulisan, heap 11 MB, 57 detik |  |
| TEST-08-JUMLAH | Minimal 10 tulisan, semuanya berbeda | PASS | 12 tulisan | [lihat](screenshots/test08-studio.png) |
| CONSOLE | Tidak ada kesalahan di console | PASS | sesuai harapan |  |

## Riset dan konten, qwen3:8b, Chromium 153.0.8010.12

25 Des 2026, 02.46 WIB. Langkah: `tests/e2e/ai.mjs`. Bukti: `evidence/e2e-ai-konten-qwen3-8b-chromium.json`.

| ID | Uji | Status | Hasil | Gambar |
|---|---|---|---|---|
| TEST-08-problem | Konten Threads: Kas laundry terasa kurang padahal outlet ramai | PASS | 3 tulisan, heap 15 MB, 33 detik |  |
| TEST-08-education | Konten Facebook Page: Menghadapi pelanggan yang mengaku bajunya hilang | PASS | 3 tulisan, heap 13 MB, 49 detik |  |
| TEST-08-soft | Konten Threads: Memantau dua cabang tanpa bolak-balik | PASS | 3 tulisan, heap 13 MB, 25 detik |  |
| TEST-08-promo | Konten Facebook Page: Harga dan masa uji coba CuciQu Pro | PASS | 3 tulisan, heap 22 MB, 28 detik |  |
| TEST-08-JUMLAH | Minimal 10 tulisan, semuanya berbeda | PASS | 12 tulisan | [lihat](screenshots/test08-studio.png) |
| CONSOLE | Tidak ada kesalahan di console | PASS | sesuai harapan |  |

## Riset dan konten, qwen3:8b, Google Chrome 159.0.8154.113

25 Des 2026, 02.35 WIB. Langkah: `tests/e2e/ai.mjs`. Bukti: `evidence/e2e-ai-riset-qwen3-8b-chrome.json`.

| ID | Uji | Status | Hasil | Gambar |
|---|---|---|---|---|
| TEST-09 | Riset dari website asli: sumber, tanggal, alasan, skor | PASS | ["74 Bagaimana cara mengatur jadwal karyawan di laundry yang banyak cabang?","72 Bagaimana cara mencetak e-receipt ke pelanggan?","71 Bagaimana cara mengaktifkan program loyalitas di CuciQu Pro?","71 Bagaimana cara menga | [lihat](screenshots/test09-riset.png) |
| CONSOLE | Tidak ada kesalahan di console | PASS | sesuai harapan |  |

## Riset dan konten, qwen3:8b, Chromium 153.0.8010.12

25 Des 2026, 02.43 WIB. Langkah: `tests/e2e/ai.mjs`. Bukti: `evidence/e2e-ai-riset-qwen3-8b-chromium.json`.

| ID | Uji | Status | Hasil | Gambar |
|---|---|---|---|---|
| TEST-09 | Riset dari website asli: sumber, tanggal, alasan, skor | PASS | ["72 Apakah CuciQu Pro bisa digunakan untuk laundry kiloan dan satuan?","72 Apakah CuciQu Pro bisa digunakan untuk laundry B2B?","72 Apakah data transaksi di CuciQu Pro bisa diakses dari berbagai perangkat?","70 Bagaiman | [lihat](screenshots/test09-riset.png) |
| CONSOLE | Tidak ada kesalahan di console | PASS | sesuai harapan |  |

## Jadwal, antrean, migrasi, Google Chrome 159.0.8154.113

25 Des 2026, 02.42 WIB. Langkah: `tests/e2e/automation.mjs`. Bukti: `evidence/e2e-automation-chrome.json`.

| ID | Uji | Status | Hasil | Gambar |
|---|---|---|---|---|
| MIGRASI | Data build lama tetap utuh setelah pembaruan | BLOCKED | BLOCKED: hanya diuji di Chromium | [lihat](screenshots/migrasi-worker-lama.png) |
| TEST-07a | Target 1–144 tersimpan dan bertahan setelah muat ulang | PASS | sesuai harapan |  |
| TEST-07b | Isian salah ditolak, nilai lama tetap | PASS | sesuai harapan |  |
| TEST-07c | 09:00–19:00, jeda 10, target 20, jeda Facebook 3 menit | PASS | 40 slot. Target 20 dari maksimal 144 per platform. Kapasitas jadwal 60 per hari dengan jeda 10 menit dan jeda Facebook 3 menit. | [lihat](screenshots/test07-jadwal.png) |
| TEST-12a | Akun bersama diperingatkan sebelum automation dijalankan | PASS | sesuai harapan | [lihat](screenshots/test12-konflik-akun.png) |
| TEST-12b | Slot dibuat per project dan tidak berubah saat project diganti | PASS | 8 slot project awal, 6 slot Project Dua | [lihat](screenshots/test12-automation-manager.png) |
| TEST-12c | Jeda satu project tidak menyentuh project lain; berhenti darurat bertahan | PASS | sesuai harapan |  |
| TEST-13a | Service worker dihentikan paksa: antrean tetap, tidak berganda | PASS | sesuai harapan |  |
| TEST-13b | Project diarsipkan: slotnya tidak dijalankan | PASS | sesuai harapan |  |
| CONSOLE | Tidak ada kesalahan di console | PASS | sesuai harapan |  |
| TANPA-PUBLIKASI | Tidak ada postingan yang terbit selama uji | PASS | sesuai harapan |  |

## Jadwal, antrean, migrasi, Chromium 153.0.8010.12

25 Des 2026, 02.43 WIB. Langkah: `tests/e2e/automation.mjs`. Bukti: `evidence/e2e-automation-chromium.json`.

| ID | Uji | Status | Hasil | Gambar |
|---|---|---|---|---|
| MIGRASI | Data build lama tetap utuh setelah pembaruan | PASS | {"brands":1,"posts":42,"queue":1,"accounts":1,"knowledge":12,"topics":0,"ideas":0,"groups":0,"media":0} | [lihat](screenshots/migrasi-worker-lama.png) |
| TEST-07a | Target 1–144 tersimpan dan bertahan setelah muat ulang | PASS | sesuai harapan |  |
| TEST-07b | Isian salah ditolak, nilai lama tetap | PASS | sesuai harapan |  |
| TEST-07c | 09:00–19:00, jeda 10, target 20, jeda Facebook 3 menit | PASS | 40 slot. Target 20 dari maksimal 144 per platform. Kapasitas jadwal 60 per hari dengan jeda 10 menit dan jeda Facebook 3 menit. | [lihat](screenshots/test07-jadwal.png) |
| TEST-12a | Akun bersama diperingatkan sebelum automation dijalankan | PASS | sesuai harapan | [lihat](screenshots/test12-konflik-akun.png) |
| TEST-12b | Slot dibuat per project dan tidak berubah saat project diganti | PASS | 8 slot project awal, 6 slot Project Dua | [lihat](screenshots/test12-automation-manager.png) |
| TEST-12c | Jeda satu project tidak menyentuh project lain; berhenti darurat bertahan | PASS | sesuai harapan |  |
| TEST-13a | Service worker dihentikan paksa: antrean tetap, tidak berganda | PASS | sesuai harapan |  |
| TEST-13b | Project diarsipkan: slotnya tidak dijalankan | PASS | sesuai harapan |  |
| CONSOLE | Tidak ada kesalahan di console | PASS | sesuai harapan |  |
| TANPA-PUBLIKASI | Tidak ada postingan yang terbit selama uji | PASS | sesuai harapan |  |

## Project, produk, materi, Google Chrome 159.0.8154.113

25 Des 2026, 02.42 WIB. Langkah: `tests/e2e/core.mjs`. Bukti: `evidence/e2e-core-chrome.json`.

| ID | Uji | Status | Hasil | Gambar |
|---|---|---|---|---|
| TEST-01 | Buat project A, B, C dan muat ulang | PASS | sesuai harapan | [lihat](screenshots/test01-project-manager.png) |
| TEST-02 | Tiga produk di A, dua di B, ubah nama dan harga | PASS | sesuai harapan | [lihat](screenshots/test02-product-manager.png) |
| TEST-03 | Knowledge A tidak terlihat di B | PASS | sesuai harapan |  |
| TEST-05 | Impor https://cuciqu.com/ asli, pilih semua, simpan, muat ulang, impor ulang | PASS | 99 materi terbaca, 99 tersimpan (23126 karakter), 0 duplikat setelah impor ulang | [lihat](screenshots/test05-pilih-semua.png) |
| TEST-06 | Pilih semua hanya untuk hasil pencarian | PASS | 30 dari 99 materi memuat "kasir" |  |
| TEST-14 | Ekspor A, impor sebagai project baru, B tidak berubah | PASS | sesuai harapan |  |
| CONSOLE | Tidak ada kesalahan di console | PASS | sesuai harapan |  |

## Project, produk, materi, Chromium 153.0.8010.12

25 Des 2026, 02.42 WIB. Langkah: `tests/e2e/core.mjs`. Bukti: `evidence/e2e-core-chromium.json`.

| ID | Uji | Status | Hasil | Gambar |
|---|---|---|---|---|
| TEST-01 | Buat project A, B, C dan muat ulang | PASS | sesuai harapan | [lihat](screenshots/test01-project-manager.png) |
| TEST-02 | Tiga produk di A, dua di B, ubah nama dan harga | PASS | sesuai harapan | [lihat](screenshots/test02-product-manager.png) |
| TEST-03 | Knowledge A tidak terlihat di B | PASS | sesuai harapan |  |
| TEST-05 | Impor https://cuciqu.com/ asli, pilih semua, simpan, muat ulang, impor ulang | PASS | 99 materi terbaca, 99 tersimpan (23126 karakter), 0 duplikat setelah impor ulang | [lihat](screenshots/test05-pilih-semua.png) |
| TEST-06 | Pilih semua hanya untuk hasil pencarian | PASS | 30 dari 99 materi memuat "kasir" |  |
| TEST-14 | Ekspor A, impor sebagai project baru, B tidak berubah | PASS | sesuai harapan |  |
| CONSOLE | Tidak ada kesalahan di console | PASS | sesuai harapan |  |

## Tampilan, Google Chrome 159.0.8154.113

25 Des 2026, 02.43 WIB. Langkah: `tests/e2e/visual.mjs`. Bukti: `evidence/e2e-visual-chrome.json`.

| ID | Uji | Status | Hasil | Gambar |
|---|---|---|---|---|
| TEST-15-1920x1080 | 31 halaman tanpa luapan | PASS | sesuai harapan |  |
| TEST-15-1600x900 | 31 halaman tanpa luapan | PASS | sesuai harapan |  |
| TEST-15-1366x768 | 31 halaman tanpa luapan | PASS | sesuai harapan |  |
| TEST-15-1280x720 | 31 halaman tanpa luapan | PASS | sesuai harapan |  |
| TEST-15-1024x768 | 31 halaman tanpa luapan | PASS | sesuai harapan |  |
| TEST-15-768x1024 | 31 halaman tanpa luapan | PASS | sesuai harapan |  |
| TEST-15-390x844 | 31 halaman tanpa luapan | PASS | sesuai harapan |  |
| TEST-15-BACA-light | Kontras dan ukuran huruf, tema light | PASS | sesuai harapan |  |
| TEST-15-BACA-dark | Kontras dan ukuran huruf, tema dark | PASS | sesuai harapan |  |
| TEST-15-ZOOM | Zoom 80–125% pada 1366×768 | PASS | sesuai harapan |  |
| CONSOLE | Tidak ada kesalahan di console | PASS | sesuai harapan |  |

## WhatsApp, Ollama asli, qwen3:8b, Google Chrome 159.0.8154.113

25 Des 2026, 02.42 WIB. Langkah: `tests/e2e/whatsapp.mjs`. Bukti: `evidence/e2e-whatsapp-ollama-chrome.json`.

| ID | Uji | Status | Hasil | Gambar |
|---|---|---|---|---|
| TEST-04 | Harga tidak tercampur antarproject  | PASS | {"Usaha A":"Harga aplikasi Kasir A adalah Rp100.000 per bulan. Aplikasi ini memiliki fitur multi-outlet dan laporan harian.","Usaha B":"Harga aplikasi Kasir B adalah Rp250.000 per bulan."} |  |
| TEST-10 | Copilot: draf diedit, dimasukkan, tidak terkirim | PASS | Harga aplikasi Kasir A adalah Rp100.000 per bulan. Fitur laporan harian tersedia dalam produk ini. | [lihat](screenshots/test10-copilot-390.png) |
| TEST-11a | Autopilot: pesan lama diabaikan, pesan baru dibalas sekali | PASS | Harga aplikasi Kasir A adalah Rp100.000 per bulan. Fitur laporan harian tersedia dalam produk ini. — Asisten AI · Ketik ADMIN untuk bantuan atau STOP untuk berhenti. | [lihat](screenshots/test11-autopilot-390.png) |
| TEST-11b | Autopilot tetap memakai project asal saat project di dasbor diganti | PASS | Harga aplikasi Kasir A adalah Rp100.000 per bulan. Fitur laporan harian tersedia dalam produk ini. — Asisten AI · Ketik ADMIN untuk bantuan atau STOP untuk berhenti. |  |
| TEST-11c | Draf manual tidak ditimpa | PASS | sesuai harapan |  |
| TEST-11d | Kontak diganti saat AI berpikir: tidak ada kiriman | PASS | sesuai harapan |  |
| TEST-11e | Berhenti darurat saat model memproses | PASS | sesuai harapan |  |
| TEST-11f | Pesan ADMIN menghentikan sesi | PASS | sesuai harapan |  |
| TEST-11g | Pesan STOP menghentikan sesi | PASS | sesuai harapan |  |
| CONSOLE | Tidak ada kesalahan di console | PASS | sesuai harapan |  |

## WhatsApp, AI tiruan, AI tiruan (simulasi), Google Chrome 159.0.8154.113

25 Des 2026, 02.44 WIB. Langkah: `tests/e2e/whatsapp.mjs`. Bukti: `evidence/e2e-whatsapp-simulasi-chrome.json`.

| ID | Uji | Status | Hasil | Gambar |
|---|---|---|---|---|
| TEST-04 | Harga tidak tercampur antarproject  | PASS | {"Usaha A":"Produk: Kasir A Deskripsi: Kasir A: aplikasi kasir untuk mencatat cucian. Fitur: Multi-outlet, laporan harian Harga: Rp100.000 per bulan","Usaha B":"Produk: Kasir B Deskripsi: Kasir B: aplikasi kasir untuk me |  |
| TEST-10 | Copilot: draf diedit, dimasukkan, tidak terkirim | PASS | Produk: Kasir A Deskripsi: Kasir A: aplikasi kasir untuk mencatat cucian. Fitur: Multi-outlet, laporan harian Harga: Rp100.000 per bulan | [lihat](screenshots/test10-copilot-390.png) |
| TEST-11a | Autopilot: pesan lama diabaikan, pesan baru dibalas sekali | PASS | Produk: Kasir A Deskripsi: Kasir A: aplikasi kasir untuk mencatat cucian. Fitur: Multi-outlet, laporan harian Harga: Rp100.000 per bulan — Asisten AI · Ketik ADMIN untuk bantuan atau STOP untuk berhenti. | [lihat](screenshots/test11-autopilot-390.png) |
| TEST-11b | Autopilot tetap memakai project asal saat project di dasbor diganti | PASS | Produk: Kasir A Deskripsi: Kasir A: aplikasi kasir untuk mencatat cucian. Fitur: Multi-outlet, laporan harian Harga: Rp100.000 per bulan — Asisten AI · Ketik ADMIN untuk bantuan atau STOP untuk berhenti. |  |
| TEST-11c | Draf manual tidak ditimpa | PASS | sesuai harapan |  |
| TEST-11d | Kontak diganti saat AI berpikir: tidak ada kiriman | PASS | sesuai harapan |  |
| TEST-11e | Berhenti darurat saat model memproses | PASS | sesuai harapan |  |
| TEST-11f | Pesan ADMIN menghentikan sesi | PASS | sesuai harapan |  |
| TEST-11g | Pesan STOP menghentikan sesi | PASS | sesuai harapan |  |
| TEST-13c | Batas permintaan (429): pesan jelas, tidak ada draf atau kiriman | PASS | Penyedia AI gagal saat menyusun jawaban: All AI providers failed — ollama/uji:1b: Ollama HTTP 429: rate limit; nvidia: provider disabled; openrouter: provider disabled |  |
| TEST-13d | Model tidak tersedia: pesan jelas, tidak ada draf atau kiriman | PASS | Penyedia AI gagal saat menyusun jawaban: All AI providers failed — ollama/uji:1b: Ollama model not installed: run "ollama pull uji:1b"; nvidia: provider disabled; openrouter: provider disabled |  |
| TEST-13e | Ollama mati: pesan jelas, tidak ada draf | PASS | Penyedia AI gagal saat menyusun jawaban: All AI providers failed — ollama/uji:1b: Ollama not running at http://localhost:49362 — start it with "ollama serve"; nvidia: provider disabled; openrouter: provider disabled |  |
| CONSOLE | Tidak ada kesalahan di console | PASS | sesuai harapan |  |

## Bug yang ditemukan pengujian

| Uji | Bug | Perbaikan | Uji ulang |
|---|---|---|---|
| TEST-02 | Pemberitahuan menutupi tombol simpan | Dipindah ke kiri bawah | Lolos |
| MIGRASI | Chrome tetap menjalankan versi lama di latar belakang setelah pembaruan | Dasbor mendeteksinya dan menawarkan muat ulang | Lolos di Chromium |
| TEST-12c | Tombol berhenti darurat bisa nonaktif saat proses lain berjalan | Tombol selalu aktif | Lolos |
| TEST-15 | Halaman melebar di layar 390 piksel; kontras kurang di Instagram | Pembungkus tabel dan warna diperbaiki | Lolos |
| TEST-09 | Riset gagal: jawaban 8 topik terpotong di 2.048 token | Batas 4.096 token dan format JSON | Lolos |
| TEST-08 | Konten mengklaim "Banyak outlet sudah menggunakan…" tanpa bukti | Dideteksi lalu diperbaiki AI | Lihat AI-QUALITY-REPORT.md |
| TEST-11a | "Tanpa kartu kredit" dianggap data sensitif, sehingga info uji coba gratis hilang | Pengecualian sempit; nomor kartu tetap ditolak | Lolos di uji mesin jawaban |

Satu uji awal sempat membuka halaman pencarian publik Threads tanpa login dari profil sementara, karena versi lama masih berjalan. Tidak ada yang diposting. Sejak itu semua alamat media sosial diblokir di tingkat DNS selama pengujian.
