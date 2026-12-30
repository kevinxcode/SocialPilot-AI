# Uji WhatsApp

**Tidak ada uji di WhatsApp Web asli.** Extension asli membaca halaman tiruan lokal yang meniru struktur WhatsApp Web. Tidak ada pesan ke nomor sungguhan; nomor yang dipakai adalah nomor contoh.

| Perilaku | AI tiruan | Ollama asli |
|---|---|---|
| Harga sesuai project | Lolos | Lolos |
| Copilot: draf bisa diedit dan tidak terkirim sendiri | Lolos | Lolos |
| Pesan lama diabaikan, pesan baru dibalas sekali | Lolos | Lolos |
| Sesi tetap di project asal | Lolos | Lolos |
| Draf manual tidak ditimpa | Lolos | Lolos |
| Kontak diganti saat AI berpikir: tidak ada kiriman | Lolos | Lolos |
| Berhenti darurat | Lolos | Lolos |
| ADMIN dan STOP menghentikan sesi | Lolos | Lolos |
| Batas permintaan, model hilang, Ollama mati | Lolos | Tidak diuji |

Pada AI tiruan, jawaban sengaja ditunda 5 detik supaya pergantian kontak dan tombol berhenti pasti terjadi saat AI bekerja. Pada Ollama asli waktunya tidak bisa dipastikan.

Autopilot semua chat pribadi hanya diuji dengan unit test. Rincian ada di [TEST-REPORT.md](TEST-REPORT.md).

## Mencoba di WhatsApp Anda sendiri

1. Isi label akun di **Pengaturan WhatsApp**.
2. Buka chat dengan nomor Anda sendiri atau rekan yang setuju.
3. Coba **Copilot** dulu, lalu **Autopilot chat ini**. Awasi selama sesi pertama.
