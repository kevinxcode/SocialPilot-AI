# Arsitektur SocialPilot AI

Chrome Extension Manifest V3: React + TypeScript + Vite, data di IndexedDB (Dexie), pengaturan di `chrome.storage.local`.

## Kontrak data (wajib dipatuhi semua modul)

**Satu project = satu baris tabel `brands`.** Kolom `brandId` di semua tabel lain adalah projectId. Nama lama dipertahankan
supaya data, ID, backup, dan sinkronisasi cloud yang sudah ada tetap berlaku.

- `getSettings(projectId)`: pengaturan milik satu project. Pekerjaan background WAJIB memakai projectId yang tersimpan pada
  job (`queue.brandId`, `posts.brandId`), bukan project yang sedang terbuka di dasbor.
- `useSettings()` / `getActiveSettings()`: khusus UI, mengikuti project yang sedang dibuka.
- `PROJECT_KEYS` (src/types/models.ts): kunci pengaturan milik project. Kunci lain dipakai bersama.
- `settings.homeProjectId`: project yang ada sebelum multi-project. Pengaturannya tetap di tingkat atas `settings`;
  project lain tersimpan di `settings.projects[id]` dan mulai dari default aman (Autopilot mati).
- `projectScope(projectId)` / `ownedBy()` (src/services/projects/scope.ts): menyaring baris milik project. Panggil
  `projectScope` SEBELUM membuka transaksi Dexie.
- Baris baru selalu diberi `brandId`; `productId` bila spesifik produk.
- `accountIdentity(platform, url)`: identitas akun sosial, untuk penguncian dan jeda bersama antarproject.
- `migrateToProjects()`: memberi pemilik pada baris lama. Idempoten, satu transaksi, tidak menghapus apa pun.
