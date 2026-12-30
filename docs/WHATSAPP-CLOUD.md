# Balasan WhatsApp Cloud API

Server ini melayani satu nomor bisnis dan satu merek. Chrome boleh ditutup selama server, Ollama lokal, dan koneksi HTTPS tetap berjalan. Gunakan nomor uji Meta terlebih dahulu. Mengaktifkan layanan pada nomor produksi mengizinkan pengiriman pesan sungguhan kepada pelanggan yang menghubungi nomor tersebut.

## Persiapan

1. Siapkan aplikasi Meta dengan WhatsApp Business Account, Phone Number ID, App Secret, dan token akses dengan izin `whatsapp_business_messaging`. Pilih versi Graph API yang didukung aplikasi. Ikuti [panduan Cloud API Meta](https://www.postman.com/meta/whatsapp-business-platform/collection/wlk6lh4/whatsapp-cloud-api).
2. Gunakan Node.js 24 dan dependensi proyek. Jalankan Ollama pada `127.0.0.1:11434`. Periksa model yang telah terpasang dengan `ollama list`. Pilih model lokal yang mendukung jawaban JSON.
3. Tambahkan variabel di bawah ke `.env.local` pada akar proyek. Pertahankan variabel lain yang sudah ada. Simpan rahasia di komputer server saja. Buat dua token acak terpisah untuk verifikasi webhook dan akses admin. Jalankan `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` sekali untuk setiap token.

```dotenv
WA_ADMIN_TOKEN=
WA_VERIFY_TOKEN=
WA_APP_SECRET=
WA_ACCESS_TOKEN=
WA_PHONE_ID=
WA_GRAPH_VERSION=
WA_OLLAMA_MODEL=
```

Isi versi dengan format `vNN.0` dan Phone Number ID dengan ID numerik dari Meta. Jalankan perintah berikut dari akar proyek.

```sh
node --env-file=.env.local --import tsx scripts/whatsapp-server.ts
```

## Sambungkan webhook

Publikasikan **hanya** jalur HTTPS `/webhook` melalui reverse proxy menuju `http://127.0.0.1:8788/webhook`. Pertahankan query string, isi mentah, dan header tanda tangan. Lindungi log proxy dari token dan isi pesan. Port admin 8787 dan Ollama 11434 harus tetap privat.

Di pengaturan WhatsApp di Meta, isi Callback URL publik, masukkan `WA_VERIFY_TOKEN`, dan berlangganan bidang `messages` untuk akun bisnis yang sesuai. Server mengembalikan challenge verifikasi GET dan memeriksa HMAC SHA-256 setiap POST memakai App Secret. Lihat [verifikasi webhook Meta](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/) dan [pengiriman pesan Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/reference/whatsapp-business-phone-number/message-api).

## Operasi

Sinkronisasi pertama mengikat nomor ke ID merek di SQLite agar percakapan tidak digunakan sebagai konteks merek lain. Pastikan pilihan merek sudah benar sebelum menyinkronkan.

- Di halaman WhatsApp ekstensi, buka Autopilot WhatsApp Cloud API. Masukkan `WA_ADMIN_TOKEN`, pilih **Hubungkan**, pastikan merek sesuai dengan nomor, lalu **Sinkronkan materi**. Profil dan materi disimpan di memori server. Ulangi setelah restart atau perubahan materi.
- Layanan dimulai dalam keadaan dijeda. Periksa pesan masuk di nomor uji melalui **Perbarui status**. Setelah siap, pilih **Aktifkan balasan otomatis**. Hanya pesan baru yang dapat memicu balasan. Jeda membatalkan proses yang belum dikirim ke Meta.
- Pesan teks hingga 1.500 karakter dan usia maksimal 15 menit diproses bergiliran. Supervisor memilih agen, agen membuat jawaban dari sumber merek, dan pemeriksa memvalidasinya. Jawaban AI tetap dapat keliru. Pesan sensitif, media, transaksi, kegagalan validasi, atau kegagalan pengiriman memerlukan admin.
- Pilih **Ambil alih** sebelum membalas melalui inbox bisnis. Gunakan **Lanjutkan AI** setelah selesai. Perintah STOP mengunci otomatisasi sampai pelanggan mengirim START dan admin menyetujui kelanjutan.
- Respons sukses API menunjukkan Meta menerima permintaan. Pastikan status penerimaan pelanggan di inbox. Peristiwa status pengiriman diabaikan. Server mencegah duplikasi berdasarkan ID pesan dan tidak mengirim ulang otomatis setelah gangguan. Periksa percakapan yang belum terjawab setelah restart.

## Penyimpanan dan pengujian

SQLite di `.wa-data/<Phone Number ID>.sqlite` menyimpan ID pesan, nomor kontak, status admin, dan maksimal 12 pesan terakhir per kontak. Beberapa pola informasi sensitif disamarkan. Basis data tidak dienkripsi oleh aplikasi. Batasi akses folder, gunakan enkripsi perangkat dan tetapkan kebijakan retensi. Hindari menghapus riwayat STOP dan ID deduplikasi saat nomor aktif.

Jalankan `npm test -- tests/whatsapp` untuk menguji server lokal menggunakan SQLite di memori, pesan bertanda tangan buatan, model simulasi dan pengiriman simulasi.
