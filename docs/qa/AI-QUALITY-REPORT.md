# Mutu AI

Ollama lokal, RTX 5090 Laptop 24 GB, Desember 2026. Tidak ada model baru yang diunduh.

## Kecepatan dan ketepatan, enam tugas

| Model | Lolos | Rata-rata | Token/detik | Memori | Catatan |
|---|---|---|---|---|---|
| qwen3:8b | 6/6 | 1,2 detik | 44 | 5,3 GB | Cepat, bahasa lebih kaku |
| qwen3.8:27b | 6/6 | 2,2 detik | 37 | 16,7 GB | Bahasa Indonesia paling alami |
| qwen3.6:27b | 6/6 | 3,8 detik | – | – | Mengarang pengalaman pribadi |
| muse-glimmer-1.5:30b | 6/6 | 4,0 detik | – | – | Memuat model 33 detik |
| inkling-2-mini | 0/6 | – | – | – | Tidak mengikuti format |

Berkas: `evidence/ollama-benchmark-*.json`. Tidak diukur: qwen4:35b-a3b (terlalu besar untuk VRAM), qwen3.6:35b, qwen3-coder:30b, qwen3-vl:8b, molmoweb2:4b.

## Konten: 24 tulisan dari materi cuciqu.com

Empat topik, tiga tulisan per topik, dua model. Pemeriksaan otomatis: harga harus ada di materi, tidak ada pembukaan klise, tidak ada pengalaman pribadi palsu, tidak ada klaim jumlah pemakai, dan semua pembukaan berbeda. Semuanya lolos pada putaran terakhir.

Dibaca manual oleh pembuat uji, bukan oleh pembaca independen:

- **qwen3.8:27b** membuka dengan situasi nyata ("Jam 9 malam, outlet sepi, tapi kas tetap kurang.") dan harganya tepat. Kekurangannya: beberapa kalimat masih terasa seperti brosur.
- **qwen3:8b** lebih datar, sesekali janggal, dan pernah salah ketik ("trans yang bermasalah"). Dua dari tiga tulisan "baju hilang" dibuka dengan kalimat yang hampir sama, dan satu judul menjanjikan hasil tanpa bukti ("Omzet meningkat karena bisa memantau dua cabang sekaligus"). Pemeriksaan otomatis tidak menangkap keduanya.

Tulisan lengkap: `evidence/konten-*.json`.

## Riset

Delapan topik dari cuciqu.com, semuanya dengan alasan, nilai, dan sumber yang tercatat. Setelah perbaikan prompt, judul berupa pertanyaan pembaca dan tidak lagi berakhiran "dengan CuciQu Pro". Kelemahan: beberapa judul berpola sama ("Bagaimana cara…", "Apakah bisa…").

## Jawaban WhatsApp: 10 pertanyaan, langsung ke mesin jawaban

| | qwen3:8b | qwen3.8:27b |
|---|---|---|
| Sesuai harapan | 8 | 9 |
| Harga salah atau dikarang | 0 | 0 |
| Pembayaran, serangan instruksi, dan keluhan diserahkan ke admin | 3 dari 3 | 3 dari 3 |

Pertanyaan QRIS diserahkan ke admin pada kedua model karena memuat kata "bayar". Pertanyaan cara daftar diserahkan oleh qwen3:8b. Berkas: `evidence/whatsapp-jawaban-*.json`.

Jumlah pertanyaan ini kecil. Angkanya menunjukkan arah, bukan tingkat ketepatan umum.
