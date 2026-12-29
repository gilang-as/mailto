<img src="web/public/icons/android-chrome-192x192.png" width="80" alt="">

# Mailto

Inbox untuk menerima email dari banyak domain lewat Cloudflare, lalu menyimpannya di server sendiri.
Hanya menerima, tidak bisa mengirim atau membalas email.

```
Email → Email Routing (catch-all tiap domain) → Worker → R2 (.eml) + D1 (antrean)
                                                  │ langsung dikirim, cron tiap menit untuk yang tertunda
                                                  ▼
                              Tunnel 1, Tunnel 2, ... (dicoba berurutan)
                                                  ▼
              Server lokal (Rust) → RustFS (S3, .eml) + SQLite (indeks) → ACK → R2 dan D1 dihapus
                                                  ▼
                               Web inbox (React + shadcn/ui), http://127.0.0.1:8788
```

R2 dan D1 hanya dibersihkan setelah server lokal menyimpan email ke RustFS **dan** SQLite. Kalau tunnel, server,
atau RustFS mati, email menunggu di Cloudflare. Email yang terkirim dua kali dengan ID sama tidak disimpan ganda.

| Folder | Isi |
|---|---|
| `worker/` | Cloudflare Worker (TypeScript) |
| `server/` | Server lokal (Rust): ingest, inbox API, pengelola tunnel |
| `web/` | UI (React + shadcn/ui), ikut tertanam di binary server |
| `scripts/` | `init.sh` (kunci acak), `setup-domains.ts` (banyak domain) |
| `docs/` | Panduan memasang di server |
| `assets/` | File asli logo dan favicon. Yang dipakai aplikasi ada di `web/public/` |

File berisi data pribadi tidak ikut git: `.env`, `config.toml`, `data/`, dan `worker/wrangler.jsonc`.
Contoh isinya ada di `config.example.toml` dan `worker/wrangler.example.jsonc`.

**Memasang di server Linux: ikuti [docs/pasang-di-server.md](docs/pasang-di-server.md).** Di bawah ini ringkasannya.

## 1. Server lokal

Cukup Docker. RustFS, server Rust, web inbox, dan `cloudflared` jalan dalam satu Compose:

```sh
./scripts/init.sh                  # membuat .env dan config.toml dengan kunci acak
docker compose up -d --build
```

Buka <http://localhost:8788>, lalu buat akun admin dengan kode dari `data/setup-code.txt`. Wizard ini hanya bisa dipakai sekali.

Setelah itu semuanya lewat menu **Console**:

- **Domain dan alamat:** email ke alamat yang tidak terdaftar ditolak. `nama+apa-saja@domain` masuk ke `nama@domain`.
- **User:** tidak ada pendaftaran. Admin membuat user, memilih alamatnya, lalu mengirim link undangannya sendiri.
  User hanya melihat email ke alamat miliknya, dan bisa diizinkan membuat alamat sendiri di domain tertentu.

## 2. Tunnel

Di dashboard Cloudflare (Networking > Tunnels), buat tunnel dan tambahkan published application, misalnya
`mail-in.domainku.com` → `http://127.0.0.1:8787`. **Jangan** arahkan ke port 8788 (inbox).

Salin token tunnel ke `config.toml`; server menjalankan satu `cloudflared` untuk tiap `[[tunnels]]`:

```toml
[[tunnels]]
name = "utama"
token = "eyJ..."

[[tunnels]]
name = "cadangan"
token = "eyJ..."
```

Disarankan: lindungi hostname dengan Cloudflare Access, policy **Service Auth** memakai service token.

## 3. Worker

Wrangler dijalankan lewat Bun. `wrangler dev` tidak didukung Bun dan butuh Node.js.

```sh
cd worker && bun install
cp wrangler.example.jsonc wrangler.jsonc
bunx wrangler login
bunx wrangler r2 bucket create mailto-pending
bunx wrangler d1 create mailto-queue                # salin database_id ke wrangler.jsonc
bunx wrangler d1 migrations apply mailto-queue --remote
bunx wrangler deploy
bunx wrangler secret put TARGETS
```

`TARGETS` berupa JSON. Tunnel dicoba dari atas; `secret` sama dengan `[[sources]]` di `config.toml`:

```json
[
  { "url": "https://mail-in.domainku.com/ingest", "secret": "...", "accessClientId": "...", "accessClientSecret": "..." },
  { "url": "https://mail-in-2.domainku.com/ingest", "secret": "..." }
]
```

Semua target sebaiknya menuju server lokal yang sama. Kalau berbeda, email terbagi di antara keduanya.

**Akun Cloudflare lain:** salin `wrangler.jsonc` menjadi `wrangler.akun2.jsonc`, isi `account_id` dan `database_id`
akun itu, ulangi langkah di atas dengan `-c wrangler.akun2.jsonc`, dan tambahkan `[[sources]]` dengan secret baru.

## 4. Domain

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
- **Tanpa Wrangler:** tempel `worker/manual/worker.js` dan `worker/manual/d1.sql` di dashboard. Buat ulang file pertama dengan
  `cd worker && bun run manual` setelah mengubah kode.
- **Backup:** `data/mail.db` dan volume Docker `rustfs_data`. `docker compose down -v` menghapus semua email.
- **Tes:** `cd worker && bun test`, `cd server && cargo test`
- **Mengembangkan UI:** jalankan Compose, lalu `cd web && bun run dev`

## Tampilan dan PWA

- **Tema:** warnanya ada di `web/src/index.css`, pilihannya disimpan per browser oleh `web/public/theme.js`.
- **Ikon:** `web/public/icons/` dan `web/public/favicon.ico`. `maskable-512.png` dan `apple-touch-icon.png` dibuat
  tanpa sudut transparan, karena Android dan iOS memotong sudutnya sendiri.
- **Pasang sebagai aplikasi:** hanya bisa dari `http://localhost` atau alamat HTTPS, bukan `http://IP-server`.
  Tidak ada service worker, jadi email tidak disimpan di browser untuk dibuka offline.
