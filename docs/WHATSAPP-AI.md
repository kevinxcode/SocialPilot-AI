# WhatsApp AI

## Cara kerja

Satu sesi terkunci pada satu project dan satu akun WhatsApp. Mengganti project di dasbor tidak mengubah sesi yang berjalan.

| Mode | Yang dilakukan |
|---|---|
| Manual | Membaca dan menyimpan chat; Anda menulis sendiri |
| Copilot | AI menyusun draf, Anda memeriksa dan menekan Kirim di WhatsApp |
| Autopilot satu chat | AI membalas pesan baru di chat yang terbuka |
| Autopilot semua chat pribadi | AI membuka chat yang mendapat pesan baru satu per satu |

Autopilot membutuhkan label akun WhatsApp di **Pengaturan WhatsApp**, tab WhatsApp yang terbuka, dan persetujuan Anda pada kotak konfirmasi. Saat mulai, bagikan tab WhatsApp di dialog Chrome supaya Autopilot tetap jalan walau tab itu tertutup.

Jika materi tidak menjawab pertanyaan, Autopilot mengatakannya dengan jujur dan menyertakan satu tautan dari website project: halaman hasil impor yang paling cocok, jika tidak ada halaman blog, jika tidak ada juga alamat website. Tautan dipilih oleh kode, bukan ditulis AI, dan tidak pernah mengarah ke website lain. Dua kali berturut-turut tidak terjawab berarti chat diserahkan ke admin.

## Pengaman

- Maksimal 15 balasan dan 60 menit per sesi.
- Pesan yang sudah ada sebelum sesi dimulai tidak dibalas, kecuali Anda menyalakan pilihannya.
- Draf manual di kotak balasan tidak pernah ditimpa.
- Kontak dan pesan terakhir diperiksa lagi tepat sebelum kirim. Bila berubah, tidak ada yang dikirim.
- Setiap pesan ditandai sebelum tombol kirim ditekan, sehingga tidak dibalas dua kali. Hasil yang tidak pasti ditandai "Perlu dicek".
- Pelanggan yang mengetik **ADMIN** diserahkan ke orang; **STOP** menghentikan balasan.
- Grup dilewati.

## Kapan AI menyerahkan ke admin

Keluhan, pembayaran, transfer, pembatalan, data sensitif, usaha mengubah instruksi AI, harga yang berbeda antarsumber, dan jawaban yang tidak didukung materi. AI juga tidak menghitung total dan tidak menulis tautan sendiri. Semua kata "bayar" dianggap urusan transaksi, jadi pertanyaan seperti "bisa bayar pakai QRIS?" ikut diserahkan.

## Data pelanggan

Chat disimpan di profil Chrome ini, maksimal 40 pesan per kontak, dan bisa dihapus per kontak. Pesan pelanggan hanya diproses Ollama lokal. Penyedia luar baru dipakai setelah Anda memberi persetujuan untuk project itu.

Untuk server tanpa browser, lihat [WHATSAPP-CLOUD.md](WHATSAPP-CLOUD.md).
