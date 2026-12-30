# Riset topik

Halaman **Riset & Tren** menjalankan tiga langkah untuk satu project.

1. **Kumpulkan sumber.** Materi pelatihan, kalender Indonesia, performa postingan, riset Threads harian, Google Trends Indonesia (RSS), alamat website atau RSS yang diisi pengguna, dan API pencarian bila diatur. Setiap sumber disimpan dengan alamat, jenis, dan waktu pengambilan.
2. **Minta usulan ke AI.** Model hanya menerima sumber bernomor dan harus menyebut nomor yang dipakai.
3. **Periksa dan nilai.** Nomor sumber yang tidak ada dibuang. Topik dengan angka yang tidak ada di sumber ditolak. Topik kembar digabung.

## Nilai 0–100

Tujuh faktor: audiens, masalah, manfaat, interaksi, kebaruan, relevansi bisnis, nilai penjualan. Bobotnya diatur di **Strategi konten**. Sebagian faktor adalah perkiraan AI; kebaruan dihitung dari umur sumber, dan interaksi memakai data postingan sendiri bila ada. Nilai dikurangi untuk topik tanpa sumber, topik yang mirip postingan baru, dan topik yang pernah ditolak.

Kemiripan memakai `bge-m3` dari Ollama lokal. Tanpa model itu dipakai kesamaan kata.

## Kejujuran sumber

- "Dengan sumber internet" hanya muncul bila topik mengutip halaman yang benar-benar terbaca.
- Bila tidak ada internet, hasil diberi tanda "Berdasarkan data lokal".
- Kata tren dan viral hanya boleh dipakai bila sumbernya memang data tren.
- Nomor telepon dan email di dalam sumber disamarkan.
- Alamat jaringan lokal ditolak, dan Chrome meminta izin untuk setiap situs.

## Diuji dengan data asli

Riset memakai https://cuciqu.com/ dan Ollama asli; lihat TEST-09 di [qa/TEST-REPORT.md](qa/TEST-REPORT.md). Google Trends dan API pencarian diuji dengan jawaban contoh, belum dengan layanan aslinya.
