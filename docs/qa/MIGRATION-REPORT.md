# Migrasi data lama

Migrasi memberi pemilik (`brandId`) pada data yang belum punya project. Tidak ada tabel yang dihapus dan tidak ada ID yang diubah. Semuanya dalam satu transaksi: bila jumlah baris berubah, semuanya dibatalkan. Menjalankannya berulang kali aman.

## Diuji

Chromium 153, profil sementara: extension versi lama (build dari kode Anda sebelum perubahan ini) diisi data contoh, lalu diganti versi baru.

| Data | Sebelum | Sesudah |
|---|---|---|
| Project | 1 | 1 |
| Postingan | 42 | 42 |
| Antrean | 1 | 1 |
| Akun | 1 | 1 |
| Materi | 12 | 12 |

Pengaturan dan API key uji tetap ada. Topik, ide, grup, dan media kosong pada uji ini; migrasinya diperiksa unit test (`tests/projects`).

**Terhalang di Google Chrome:** profil uji tanpa Mode Pengembang menonaktifkan extension setelah dimuat ulang. Data asli Anda tidak disentuh.

## Sebelum Anda memperbarui

1. Buka versi lama, lalu **Pengaturan → Ekspor JSON**. API key tidak ikut dalam cadangan, jadi simpan sendiri.
2. Muat ulang extension di `chrome://extensions`.
3. Bila pita merah muncul di dasbor, klik **Muat ulang extension**.
