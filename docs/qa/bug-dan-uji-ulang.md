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
