# Panduan untuk agent

Mailto adalah inbox **terima-saja**: Cloudflare Email Routing → Worker → R2 + D1 (sementara) → Tunnel → server Rust →
RustFS + SQLite. Gambaran lengkap dan cara memasang ada di [README.id.md](README.id.md), dan versi
Inggrisnya di [README.md](README.md). Kalau cara pakai berubah, ubah keduanya.

## Mulai dari sini

1. Baca file ini sampai selesai.
2. Baca [docs/handoff.md](docs/handoff.md): apa yang sudah selesai, apa berikutnya, keputusan yang sudah diambil.
3. Baca `HANDOFF.local.md` kalau ada: keadaan instalasi yang sedang dipakai dan siapa mengerjakan apa. File ini tidak ikut git dan
   hanya ada di checkout utama. Dari worktree: `cat "$(git rev-parse --path-format=absolute --git-common-dir)/../HANDOFF.local.md"`.
4. Jalankan `git status` dan `git log --oneline -10`. Kalau isinya berbeda dengan catatan handoff, percayai kode dan git, lalu
   betulkan catatannya.

## Aturan

- **Jawab pemilik proyek dalam bahasa Indonesia**, singkat dan tanpa istilah yang tidak perlu. Log, komentar, dokumentasi,
  dan pesan commit juga bahasa Indonesia. Alasan penolakan email (`setReject`) tetap bahasa Inggris karena dibaca server pengirim.
- **Rahasia tidak pernah masuk git, log, atau jawaban:** `.env`, `config.toml`, `data/`, `worker/wrangler.jsonc`,
  `worker/wrangler.akun*.jsonc`, `worker/targets*.json`, `HANDOFF.local.md`. Domain, alamat email, dan ID akun yang asli juga tidak
  boleh ada di file yang ikut git; pakai `domainku.com`. Repo ini direncanakan menjadi publik.
- **Tanya dulu** sebelum: push, deploy Worker, `wrangler secret put`, migrasi D1 `--remote`, mengubah DNS atau Email Routing,
  memasang ulang container yang dipakai, dan menghapus data apa pun. Izin untuk satu tindakan tidak berlaku untuk tindakan berikutnya.
- **Jangan pernah** menjalankan `docker compose down -v`. Perintah itu menghapus semua email.
- Jangan menguji dengan `data/` atau RustFS yang sedang dipakai. Buat `config.toml` lain dengan port, `data_dir`, dan bucket sendiri.
- Hentikan hanya proses dan container yang kamu jalankan sendiri.

## Peta kode

| File | Isi |
|---|---|
| `worker/src/index.ts` | Pintu masuk: handler email dan cron |
| `worker/src/relay.ts` | Seluruh logika Worker: batas, blokir, cek alamat, antrean, kirim, hapus setelah ACK |
| `worker/migrations/` | Skema D1 (`queue`, `usage`, `counters`, `blocks`) |
| `worker/manual/` | Hasil build untuk ditempel di dashboard. `worker.js` jangan diedit tangan |
| `server/src/main.rs` | Urutan start: database, port, S3, tunnel, kode setup |
| `server/src/ingest.rs` | Port 8787, tujuan tunnel: `/ingest`, `/check`, `/health` |
| `server/src/ui.rs` | Port 8788: API inbox, file web, pemeriksaan Host, login, dan admin |
| `server/src/account.rs` | Route wizard, login, undangan, password, alamat, `/api/admin/*` (`admin()` untuk kedua peran admin, `owner()` hanya super admin) |
| `server/src/users.rs` | Skema versi 2 dan 3, peran, dan semua query user, sesi, domain, alamat, aktivitas |
| `server/src/db.rs` | Koneksi SQLite, migrasi, email, pencarian, aturan blokir |
| `server/src/totp.rs` | Skema versi 6, verifikasi dua langkah, kode cadangan, alamat inbox di internet, dan perintah `reset-2fa` |
| `server/src/tags.rs` | Skema versi 7 dan 8, tag bertingkat dan filter otomatis milik tiap orang |
| `server/src/auth.rs` | argon2, token, pembatas percobaan login |
| `server/src/connections.rs` | Skema versi 4 dan 5, tunnel dan akun Cloudflare dari UI, enkripsi token, impor dari `config.toml`, angka Ringkasan |
| `server/src/tunnel.rs` | Satu proses `cloudflared` per tunnel; bisa ditambah, diganti, dan dihentikan selagi jalan |
| `server/src/{mail,spam,store,config}.rs` | Parse email, skor spam, S3, `config.toml` |
| `web/src/root.tsx` | Memilih wizard, login, halaman undangan, atau inbox |
| `web/src/App.tsx` | Inbox |
| `web/src/components/settings.tsx`, `settings-*.tsx` | Kelola workspace (Ringkasan, Orang, Aturan blokir, dan lainnya) dan Akun saya (Profil, Keamanan, Tampilan). Daftar bagian dan perannya ada di `web/src/lib/sections.ts` |
| `web/src/components/two-step.tsx`, `settings-internet.tsx` | Dua langkah di Akun saya > Keamanan dan halaman masuk; Buka dari internet |
| `web/src/components/workspace.tsx`, `workspace-map.tsx` | Akun > domain > alamat > orang: tampilan Susunan dan Peta |
| `web/src/components/workspace-dialogs.tsx`, `person-form.tsx`, `address-form.tsx`, `connection-forms.tsx` | Semua dialog. Dibuka dari mana saja lewat `useWorkspace().open()` |
| `web/src/components/connect-domain.tsx` | Alur Hubungkan domain; melewati langkah yang sudah beres |
| `web/src/components/app-sidebar.tsx`, `command-palette.tsx` | Menu (kotak masuk dan kelola) dan pencarian ⌘K |
| `web/src/components/settings-tags.tsx`, `tag.tsx` | Tag dan filter otomatis di Akun saya |
| `web/src/components/site-header.tsx`, `status-menu.tsx` | Satu pencarian untuk semuanya, dan tombol Status (super admin) |
| `web/src/hooks/use-workspace.ts`, `use-route.ts` | Data bersama untuk halaman kelola, dan alamat halaman setelah `#` |
| `web/src/lib/health.ts` | Aturan "Perlu perhatianmu" dan pesan masalah dalam bahasa biasa |
| `web/src/components/cloudflare-guide.tsx`, `guide-scene.tsx` | Langkah Cloudflare di dalam Hubungkan domain dan ilustrasi bergeraknya |
| `docs/diagrams.md`, `docs/images/` | Diagram (Mermaid dan gambar) dan screenshot untuk README. Data di dalamnya contoh |
| `tests/` | Tes akun, peran, dua langkah, dan koneksi lewat HTTP, dengan server sungguhan dan `cloudflared` tiruan |
| `web/src/lib/i18n.ts`, `en.ts` | Dua bahasa: `tr()`, `fromServer()`, dan kamus Inggris |
| `web/src/lib/api.ts` | Semua panggilan API dan tipenya |
| `web/src/components/ui/` | Komponen shadcn/ui |

## Yang tidak boleh rusak

1. **Email tidak hilang.** Worker menghapus R2 dan D1 hanya setelah jawaban 200 dengan `id` dan `size` yang sama persis. Server menjawab
   begitu hanya setelah RustFS **dan** SQLite menyimpan. Satu-satunya pengecualian: alamat tidak terdaftar, di-ACK lalu dibuang.
2. **Ragu berarti terima.** Worker menolak dengan `Address not found` hanya kalau server jelas menjawab `known: false`. Server mati,
   timeout, atau jawaban aneh: email masuk antrean. Sebelum admin dibuat, semua alamat diterima.
3. **Kirim ulang aman.** Pasangan `(source, id)` unik; ID yang sama dengan ukuran berbeda dijawab 409.
4. **Alamat jalur email tidak pernah menampilkan inbox.** Port ingest dan port UI terpisah, dengan alamat berbeda. Inbox hanya menjawab alamat internet
   yang diisi super admin di **Buka dari internet**, dan dari sana admin wajib memakai dua langkah (`guard` dan `require_user` di `ui.rs`).
5. **Hak akses diperiksa di server.** User hanya melihat email yang alamatnya ada di `address_users`, termasuk untuk
   pencarian, file `.eml`, dan lampiran. Menyembunyikan tombol di UI bukan pengamanan.
6. **Wizard super admin hanya sekali.** Tidak ada pendaftaran; akun hanya dibuat admin.
7. **Admin domain tidak bisa keluar dari domainnya.** Setiap perubahan lewat `can_manage` dan `check_input` di `users.rs`, di dalam
   transaksi yang sama. Ia tidak boleh mereset user yang juga punya akses di domain lain.
8. **Database hanya menyimpan hash** dari token sesi, undangan, dan secret akun. Token tunnel dan rahasia dua langkah dienkripsi (`Vault`). Rahasia dua
   langkah hanya dijawab sekali saat dipasang, token tunnel tidak pernah.

### Kontrak Worker dan server

Kedua sisi di-deploy terpisah, jadi perubahan harus tetap cocok dengan versi lama. Pasang server dulu, baru Worker.

- `POST /check`, body `{"to"}` → `{"ok": true, "known": bool}`
- `POST /ingest`, body isi `.eml`, header `x-mail-meta` (JSON yang di-percent-encode: `id`, `from`, `to`, `received_at`, `size`,
  `rules_version`) → `{"ok": true, "id", "size", "rules"?}`. `rules` membawa perubahan daftar blokir.
- Keduanya memakai `Authorization: Bearer <secret>`. Secret itu menentukan `sources` di database, biasanya satu per akun Cloudflare.

### Teks dan tampilan

UI punya dua bahasa. Tulis teks Indonesianya di kode dengan `tr("Hapus {0}?", nama)`, lalu Inggrisnya di `web/src/lib/en.ts`. Pesan dari server tetap
bahasa Indonesia dan diterjemahkan di web lewat `SERVER` di file yang sama. `tests/i18n.test.ts` gagal kalau ada yang terlewat. Jangan membandingkan hasil
`tr()` dengan teks Indonesia.

Pemilik proyek minta UI yang dipahami orang awam:

- Pakai kata sehari-hari: "jalur masuk", bukan tunnel; "orang", bukan user. Istilah Cloudflare hanya saat orang harus mencarinya di dashboard.
- Tiap masalah menyebut akibatnya untuk email dan punya tombol ke perbaikannya. Pesan mentah masuk ke "Detail teknis".
- Keadaan selalu ikon **dan** tulisan, tidak pernah warna saja.

## Perintah

| Bagian | Pemeriksaan |
|---|---|
| Worker | `cd worker && bun install && bun test && bun run typecheck` |
| Web | `cd web && bun install && bun run build && bun run lint` |
| Server | `cd server && cargo test` |
| Akun, peran, koneksi | `cd server && cargo build && cd .. && bun test tests` |
| Terjemahan | `bun test tests/i18n.test.ts` |
| Semua | `docker compose build` (hanya membuat image, tidak memasangnya) |

- Build web dulu sebelum server. `web/dist` ditanam ke binary, jadi tanpa folder itu server tidak bisa di-compile.
- Untuk web pakai `build`, bukan `typecheck`: skrip `typecheck` tidak memeriksa project reference.
- `lint` punya satu error lama di `web/src/hooks/use-mobile.ts`. Selain itu harus bersih.
- Setelah mengubah `worker/src/`, jalankan `bun run manual` dan commit hasilnya.
- Langkah Cloudflare ada di dua tempat: `docs/cloudflare-manual.md` dan `cloudflare-guide.tsx`. Ubah keduanya bersamaan.
- Wrangler: `bunx wrangler`. Untuk akun selain yang utama, **selalu** tambahkan `-c wrangler.akunN.jsonc`.

## Mengubah skema

- SQLite: tambahkan blok `if version < 9` di `db.rs` dengan `PRAGMA user_version = 9`. Jangan mengubah migrasi yang sudah ada,
  karena sudah berjalan di instalasi nyata. Backup `data/` sebelum memasang.
- D1: tambahkan file bernomor baru di `worker/migrations/`, dan samakan `worker/manual/d1.sql`.

## Bekerja bersama agent lain

- Satu tugas, satu branch, satu worktree: `git worktree add ../mailto-<tugas> -b <tugas>`. Jangan mengedit checkout yang sama bersamaan.
- Sebelum mulai, catat tugas dan file yang akan disentuh di tabel "Sedang dikerjakan" pada `HANDOFF.local.md`. Kalau file yang sama
  sudah diambil agent lain, pilih tugas lain atau tanya pemilik proyek.
- Hanya satu agent pada satu waktu untuk: skema SQLite atau D1, kontrak Worker dan server, `Cargo.lock`/`bun.lock`, dan apa pun yang
  menyentuh instalasi yang sedang dipakai.
- Jangan membuang atau menimpa perubahan yang bukan milikmu.

## Sebelum selesai atau berhenti di tengah jalan

1. Jalankan pemeriksaan untuk bagian yang diubah. Kalau ada yang gagal atau belum dicoba, tulis apa adanya.
2. Perbarui `docs/handoff.md` (status dan keputusan) dan README kalau cara pakainya berubah.
3. Di `HANDOFF.local.md`, hapus barismu dari "Sedang dikerjakan", perbarui keadaan instalasi kalau berubah, dan isi catatan serah
   terima kalau pekerjaannya belum selesai.
4. Periksa `git diff --staged` dari rahasia dan data pribadi sebelum commit.
