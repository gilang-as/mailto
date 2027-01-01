# Panduan lanjutan

Rincian yang tidak ada di [README](../README.id.md): aturan akun, memasang Worker dengan Wrangler, banyak domain sekaligus, batas pemakaian,
dan pembaruan dari versi lama.

## Akun, alamat, dan peran

- **Alamat:** email ke alamat yang tidak terdaftar ditolak. `nama+apa-saja@domain` masuk ke `nama@domain`.
  Domain baru juga harus diarahkan ke Worker di Cloudflare (lihat [Banyak domain sekaligus](#banyak-domain-sekaligus) atau panduan **Hubungkan domain**).
- **Akun:** tidak ada pendaftaran. Admin membuat akun dengan satu email utama, yang dipakai untuk masuk dan langsung terdaftar sebagai
  alamat. Email tambahan bisa dari domain lain dan boleh dipakai bersama, misalnya `sales@`; email utama tidak bisa dibagi.
- **Masuk pertama kali:** lewat link undangan, atau password sementara yang wajib diganti. Keduanya berlaku 7 hari. Lupa password
  ditangani dengan cara yang sama dari bagian **Orang**.
- **Peran:**

  | | Super admin | Admin domain | User |
  |---|---|---|---|
  | Membuat dan mereset user, mengatur alamat | Semua | Hanya di domainnya | - |
  | Membuat alamat untuk diri sendiri | Ya | Di domainnya | Kalau diizinkan |
  | Domain, peran, koneksi Cloudflare, catatan aktivitas | Ya | - | - |

  Admin domain hanya bisa mengurus user yang semua alamatnya ada di domainnya. Admin tidak otomatis melihat email orang lain, tetapi
  ia bisa memasang alamat ke akun lain atau mereset password; semua itu tercatat di **Aktivitas**.
- **Verifikasi dua langkah:** dinyalakan tiap orang di **Akun saya > Keamanan**, dengan 8 kode cadangan. Kalau HP dan kodenya hilang, admin mematikannya dari
  **Orang**. Super admin satu-satunya bisa memakai perintah di server:
  `docker compose run --rm mailto mailto-server /etc/mailto/config.toml reset-2fa EMAIL`
- **Dari internet:** tambahkan hostname kedua di tunnel, misalnya `inbox.domainku.com` ke `http://127.0.0.1:8788`. Tidak ada yang perlu diisi di Mailto. Dari sana admin
  wajib memakai dua langkah.
- **Akses AI:** buat kunci di **Akun saya > Akses AI**. Halaman itu menampilkan alamat MCP dan perintah siap salin untuk Claude Code. Hanya bisa membaca.
- **Blokir:** dari super admin berlaku untuk semua dan ditolak di Cloudflare; dari yang lain hanya masuk ke Spam miliknya.

- **Akun Cloudflare:** satu akun berisi banyak domain. Mailto mencatat domain ada di akun mana dari email yang datang. Tunnel dan akun ditambah, diganti, dites, atau dihapus tanpa
  mengedit file dan tanpa mulai ulang.

## Worker dengan Wrangler

Lebih suka lewat dashboard, tanpa Wrangler? Ikuti [cloudflare-manual.md](cloudflare-manual.md), termasuk untuk akun kedua dan seterusnya.

Wrangler dijalankan lewat Bun. `wrangler dev` tidak didukung Bun dan butuh Node.js.

```sh
cd worker && bun install
cp wrangler.example.jsonc wrangler.jsonc
bunx wrangler login
bunx wrangler r2 bucket create mailto-pending
bunx wrangler d1 create mailto-queue                # salin database_id ke wrangler.jsonc
bunx wrangler deploy
bunx wrangler secret put TARGETS
```

`TARGETS` berupa JSON. Tunnel dicoba dari atas; alamat dan secret-nya ada di kode yang disiapkan Mailto
(**Jalur masuk > Kode Worker**), di baris `BUILT_IN`. Untuk tunnel cadangan atau Access, lengkapi sendiri seperti ini:

```json
[
  { "url": "https://mail-in.domainku.com/ingest", "secret": "...", "accessClientId": "...", "accessClientSecret": "..." },
  { "url": "https://mail-in-2.domainku.com/ingest", "secret": "..." }
]
```

Semua target sebaiknya menuju server lokal yang sama. Kalau berbeda, email terbagi di antara keduanya.

### Akun Cloudflare lain

Tiap akun butuh Worker, R2, dan D1 sendiri, tetapi boleh memakai tunnel yang sama.

1. Klik **Hubungkan domain**, pilih **Akun lain**. Secret hanya ditampilkan sekali.
2. Salin `wrangler.example.jsonc` menjadi `wrangler.akun2.jsonc`, tambahkan `"account_id": "..."` (dari
   `bunx wrangler whoami` setelah login ke akun itu), dan isi `database_id`.
3. Ulangi perintah di atas dengan `-c wrangler.akun2.jsonc` di setiap perintah. Tanpa itu, perintahnya memakai konfigurasi
   akun utama. `TARGETS` berisi URL yang sama dengan secret baru.

## Banyak domain sekaligus

Token API perlu izin Zone Read, DNS Edit, Zone Settings Edit, dan Email Routing Rules Edit.

```sh
export CLOUDFLARE_API_TOKEN=...
bun scripts/setup-domains.ts --all                 # hanya menampilkan rencana
bun scripts/setup-domains.ts domain-a.com domain-b.com --apply
```

Domain yang MX-nya masih ke layanan lain (Google Workspace, Zoho, cPanel) dan domain dengan catch-all aktif
**dilewati**, kecuali memakai `--replace-mx` / `--replace-catch-all`. Catch-all tidak mencakup subdomain, dan
aturan alamat khusus yang sudah ada di Email Routing tetap didahulukan.

## Pemeliharaan

- **Update dari versi dengan `[[tunnels]]` dan `[[sources]]`:** isinya diimpor otomatis sekali saat pertama kali jalan. Setelah itu yang
  dipakai adalah **Jalur masuk**, dan perubahan di `config.toml` diabaikan. Blok lamanya boleh dihapus setelah semuanya jalan.
- **Ganti secret akun:** **Jalur masuk > Kode Worker**, lalu tempel kodenya di Cloudflare. Yang lama tetap berlaku sampai yang baru dipakai, jadi tidak ada email yang tertahan.
- **Update dari versi dengan username:** backup `data/` dulu, karena versi lama tidak bisa membuka database yang sudah diperbarui. Admin lama
  menjadi super admin dan tetap masuk dengan username-nya, sampai email utamanya diisi di **Orang**.
- **Update dari versi satu password:** backup `data/`, update server lebih dulu, baru Worker. Password `[ui]` di `config.toml`
  tidak dipakai lagi. Admin pertama mewarisi semua email lama, dan alamat yang pernah menerima email otomatis terdaftar.

- **Lihat antrean:** `bunx wrangler d1 execute mailto-queue --remote --command "SELECT rcpt_to, attempts, last_error FROM queue"`
- **Kecepatan mengosongkan antrean:** `BATCH_SIZE` di `wrangler.jsonc`, default 5 email per menit (aman untuk paket gratis).
- **Batas** (`vars` di `worker/wrangler.jsonc`, lalu deploy ulang):

  | Nama | Default | Kalau tercapai |
  |---|---|---|
  | `MAX_MESSAGE_MB` | 25 | Ditolak permanen |
  | `MAX_PENDING_MB`, `MAX_PENDING_EMAILS` | 5000 MB, 20000 email | Ditolak sementara |
  | `MAX_EMAILS_PER_DAY` | 3000 | Ditolak sementara |
  | `MAX_PER_DOMAIN_PER_DAY`, `MAX_PER_SENDER_PER_DAY` | 1000, 200 | Ditolak sementara |

  Hari dihitung dalam UTC. Kuota gratis R2 dan D1 dihitung per akun, termasuk bucket dan database lain.
- **Anti spam:** nilai dan ambangnya ada di `server/src/spam.rs`. Email yang diblokir dari inbox ditolak di Worker;
  perubahannya terkirim bersama ACK email berikutnya.
- **Tanpa Wrangler:** ikuti [cloudflare-manual.md](cloudflare-manual.md). Buat ulang `worker/manual/worker.js` dengan
  `cd worker && bun run manual` setelah mengubah kode.
- **Backup:** database dan isi email, lihat [pasang-di-server.md](pasang-di-server.md). `docker compose down -v` menghapus semua email.
- **Tes:** `cd worker && bun test`, `cd server && cargo test && cargo build`, lalu `bun test tests` dari folder utama
- **Mengembangkan UI:** jalankan Compose, lalu `cd web && bun run dev`

## Tampilan dan PWA

- **Tampilan:** mode dan warnanya dipilih di **Akun saya > Bahasa & tampilan**. Warnanya ada di `web/src/index.css`, pilihannya disimpan per browser oleh `web/public/theme.js`.
- **Ikon:** `web/public/icons/` dan `web/public/favicon.ico`. `maskable-512.png` dan `apple-touch-icon.png` dibuat
  tanpa sudut transparan, karena Android dan iOS memotong sudutnya sendiri.
- **Pasang sebagai aplikasi:** hanya bisa dari `http://localhost` atau alamat HTTPS, bukan `http://IP-server`.
  Tidak ada service worker, jadi email tidak disimpan di browser untuk dibuka offline.

## File pribadi

File berisi data pribadi tidak ikut git: `.env`, `config.toml`, `data/`, `worker/wrangler.jsonc`,
`worker/wrangler.akun*.jsonc`, `worker/targets*.json`, dan `HANDOFF.local.md`.
Contoh isinya ada di `config.example.toml` dan `worker/wrangler.example.jsonc`.
