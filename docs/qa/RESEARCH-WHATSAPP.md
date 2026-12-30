# Riset topik dan WhatsApp AI

## Memulai per project

1. Pilih project dan periksa produk aktif, harga, tautan pendaftaran, serta tanggal verifikasi. Di Pusat Pelatihan, periksa materi website yang akan disetujui.
2. Di Manajemen Model, muat ulang daftar Ollama dan tinjau rekomendasi model lokal. Penerapan bersifat opsional. Model yang disematkan ke agen tidak memakai cadangan. Editor juga menjalankan penyuntingan bahasa. Pencarian semantik memakai bge-m3 jika tersedia.
3. Di Kotak Masuk WhatsApp, baca chat aktif dan centang izin riset hanya jika pelanggan mengizinkan. Di Riset & Tren, pilih Tema WhatsApp lalu Simpan sumber atau Mulai riset.
4. Untuk pemantauan, masukkan URL publik kompetitor dan izinkan akses situs yang diinginkan. Aktifkan Autopilot dan pemilihan topik riset di Strategi konten. Di dalam jam aktif, riset berjalan saat stok topik menipis atau saat pemeriksaan mingguan jatuh tempo. Percobaan yang gagal juga dihitung untuk membatasi panggilan AI.
5. Untuk balasan langsung, buka WhatsApp Web dan pastikan akun cocok dengan label di pengaturan project. Mulai dari satu chat uji. Mode semua chat dapat mengirim balasan pribadi tanpa persetujuan per pesan. Hentikan sesi sebelum berganti akun.

## Cara membaca hasil

- Tema berasal dari daftar kategori lokal. Hanya pesan masuk pada chat aktif dalam 30 hari terakhir yang diproses, maksimal 40 pesan terakhir yang tersimpan per chat. Minimal tiga kontak berbeda dengan izin per produk. Jika ada beberapa produk, chat tanpa produk dilewati. STOP mengecualikan kontak. Nama, nomor, catatan dan isi pesan tidak disisipkan ke sumber riset ini. Pengaturan ini khusus riset. Agen balasan tetap memerlukan konteks chat untuk menjawab.
- Menonaktifkan sumber menghentikan pengumpulan berikutnya. Topik yang sudah disimpan tetap tersedia di riwayat. Autopilot dengan pemilihan riset melewati topik bersumber dari WhatsApp jika sumber ini dinonaktifkan.
- Perkiraan interaksi adalah rata-rata historis dari minimal tiga postingan serupa yang terukur. Perbandingan A/B di Analitik menggunakan angka kunjungan dan pembelian yang dimasukkan manual. Gunakan periode pengamatan yang setara dan tautan berbeda untuk tiap versi. Tidak ada pembagian audiens otomatis.
- Konversi di Calon Pelanggan memakai jumlah chat dengan tahap berhasil dibagi semua chat per produk. Label minat dari pesan masuk terakhir bersifat indikatif. Penjualan harus ditandai sendiri.
- Batas Web berlaku di profil Chrome ini berdasarkan label akun. Maksimal 30 balasan per jam, 5 per kontak per jam dan jeda 20 detik. Pengiriman yang meragukan memerlukan pemeriksaan manual.

## Uji Chrome dengan profil sementara

Jalankan dari akar repo di PowerShell dengan Google Chrome terpasang. Uji riset membutuhkan Ollama lokal dan model yang dipilih. Uji WhatsApp menggunakan halaman tiruan serta layanan AI simulasi lokal.

```powershell
npm.cmd run build
$env:BROWSER = 'chrome'
$env:MODEL = 'qwen3.8:27b'
node tests/e2e/insights.mjs
node tests/e2e/wa-inbox.mjs
```

Uji ini tidak memverifikasi perubahan struktur halaman WhatsApp produksi atau pengiriman ke penerima nyata.
