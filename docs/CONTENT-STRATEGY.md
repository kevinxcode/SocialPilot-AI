# Strategi konten

## Memilih topik dan produk

Autopilot memilih topik dalam urutan ini: topik yang Anda setujui, topik riset yang masih berlaku, lalu daftar topik project. Topik yang baru dibahas dilewati selama masa jeda yang diatur.

Produk dipilih otomatis bergiliran menurut prioritas dan bobot, atau dikunci ke produk tertentu. Hanya produk aktif yang dipakai. Bauran jenis konten (edukasi, masalah sehari-hari, cerita, promosi, dan lainnya) diatur per project.

## Menulis seperti orang

1. Prompt memakai kebiasaan dan istilah dari materi project, serta gaya di **Kepribadian AI**.
2. Kode mencari tanda tulisan mesin: pembukaan klise, terlalu banyak emoji atau tanda seru, daftar berpola, pembukaan yang sama dengan postingan terbaru, dan klaim "banyak yang sudah memakai" tanpa bukti.
3. Bila ada temuan, AI diminta memperbaiki satu kali. Perbaikan hanya dipakai bila lebih bersih dan tidak menambah angka atau tautan. Bila gagal, tulisan asli tetap dipakai, jadi **baca dulu sebelum terbit**.
4. Harga dan angka yang tidak ada di materi project ditolak sebelum terbit.

## Memilih model

| Keperluan | Saran | Alasan |
|---|---|---|
| Menulis postingan | `qwen3.8:27b` | Bahasa Indonesia paling alami pada pengujian ini; butuh sekitar 17 GB VRAM |
| WhatsApp dan tugas cepat | `qwen3:8b` | Sekitar 1–2 detik per langkah, 5 GB VRAM |
| Kemiripan dan pencarian materi | `bge-m3` | Berjalan lokal |

Angkanya ada di [qa/AI-QUALITY-REPORT.md](qa/AI-QUALITY-REPORT.md).
