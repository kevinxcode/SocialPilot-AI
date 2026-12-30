# Agen AI

Tidak semua "agen" memanggil model AI. Langkah yang harus pasti (harga, jeda, kepemilikan project) dikerjakan kode biasa, karena model bisa salah.

## Konten

| Agen | Dikerjakan oleh | Tugas | Kode |
|---|---|---|---|
| Supervisor | Kode | Menyusun jadwal, giliran project, menjalankan slot | `autopilot/planner.ts`, `rotation.ts`, `publishing/PublishingQueue.ts` |
| Researcher | AI + kode | Mengumpulkan sumber dan mengusulkan topik | `research/engine.ts` |
| Audience | AI (bagian Researcher) | Menentukan pembaca dan masalahnya pada tiap topik | `research/engine.ts` |
| Strategist | Kode | Bauran jenis konten, pilihan produk, bobot nilai | `research/select.ts`, `research/score.ts` |
| Writer | AI | Menulis variasi postingan | `content/generate.ts` |
| Editor | AI, bila ada temuan | Memperbaiki bahasa kaku; meninjau draf bila Multi-agent aktif | `content/humanize.ts`, `autopilot/editor.ts` |
| Fact checker | Kode | Menolak angka dan harga yang tidak ada di materi project | `content/validate.ts` |
| Platform | Kode | Batas huruf, hashtag | `content/validate.ts` |
| Visual | Kode | Memilih media project; prompt gambar | `media/pick.ts` |
| Publisher | Kode | Antrean, penguncian akun, verifikasi terbit | `publishing/` |
| Analyst | AI, manual | Membandingkan performa dan menyarankan eksperimen | `autopilot/advisors.ts` |

## WhatsApp

Pemeriksaan kode → supervisor → pemilih produk → jawaban (sales, support, atau service) → pemeriksaan sumber oleh kode → validator AI. Rinciannya ada di [WHATSAPP-AI.md](WHATSAPP-AI.md).

## Aturan bersama

- Setiap panggilan membawa `projectId`. Pengaturan, anggaran, dan catatan pemakaian mengikuti project itu, bukan project yang sedang dibuka.
- Model, batas token, waktu tunggu, dan suhu tiap agen dapat diatur di **Model AI**.
- Riwayat ada di **Riwayat Agen**: agen, model, durasi, token, dan hasil. Isi pesan pelanggan dan API key tidak dicatat.
- Penyedia yang gagal berulang kali diistirahatkan sebentar bila ada penyedia lain yang bisa menggantikan.
