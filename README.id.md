<img src="web/public/icons/android-chrome-192x192.png" width="80" alt="">

# Mailto

[English](README.md) · Bahasa Indonesia

Inbox untuk menerima email dari banyak domain lewat Cloudflare, lalu menyimpannya di server sendiri.
Hanya menerima, tidak bisa mengirim atau membalas email.

- Banyak domain, banyak akun Cloudflare, satu inbox
- Akun dibuat admin, seperti email kantor: satu email utama untuk masuk, ditambah email lain di domain mana pun
- Tiga peran: super admin, admin domain, dan user; tiap orang hanya melihat email ke alamat miliknya
- Alamat yang tidak terdaftar ditolak sebelum email disimpan
- Email menunggu di Cloudflare selama server mati, lalu dihapus dari sana setelah terkirim
- Tag dan filter otomatis milik tiap orang: email yang cocok dengan pengirim, alamat, atau kata langsung diberi tag
- Tag bisa bertingkat, dan grup seperti `tech@` atau `cs@` bisa dibuat, diubah, dan dihapus
- Pemantauan tiap domain: email masuk, spam, ditolak, waktu sampai, jam ramai, penyimpanan, dan keadaan jalurnya
- Akses AI lewat MCP: tiap orang membuat kuncinya sendiri, hanya untuk membaca email miliknya
- SQLite atau PostgreSQL, RustFS atau S3 lain, dipasang dengan Docker atau langsung di VM
- Verifikasi dua langkah, wajib untuk admin yang masuk lewat internet
- Bahasa Indonesia dan Inggris: mengikuti bahasa browser, bisa diganti di **Akun saya > Bahasa & tampilan**
- Isi email dibersihkan, diisolasi, dan selalu di tengah. Undangan acara, kontak, dan link YouTube atau Vimeo tampil sebagai kartu; lampiran gambar, PDF, video, audio, dan teks bisa dilihat dulu. Bisa mengunduh email asli, semua lampiran (.zip), atau mencetaknya ke PDF
- **Detail** di tiap email: hasil SPF, DKIM, dan DMARC, perjalanan dengan jedanya, semua header, dan kode aslinya
- Wajah bergerak sebagai avatar ([BoopFace](https://github.com/CX-ArtLab/BoopFace)): dibuatkan atau diatur sendiri di **Akun saya > Profil > Ubah wajah**, mengikuti kursor, dan bereaksi pada yang kamu lakukan. Tiap reaksinya bisa diganti atau dimatikan
- Anti spam, batas pemakaian harian, mode terang dan gelap tanpa warna atau dengan 6 warna, dan bisa dipasang sebagai PWA

```
Email → Email Routing (catch-all tiap domain) → Worker → R2 (.eml) + D1 (antrean)
                                                  │ alamat ditanyakan ke server: tidak terdaftar = ditolak
                                                  │ langsung dikirim, cron tiap menit untuk yang tertunda
                                                  ▼
                              Tunnel 1, Tunnel 2, ... (dicoba berurutan)
                                                  ▼
              Server lokal (Rust) → RustFS atau S3 (.eml) + SQLite atau PostgreSQL (indeks) → ACK → R2 dan D1 dihapus
                                                  ▼
                               Web inbox (React + shadcn/ui), http://127.0.0.1:8788
```

R2 dan D1 hanya dibersihkan setelah server lokal menyimpan email ke penyimpanan **dan** database. Kalau tunnel, server,
atau penyimpanan mati, email menunggu di Cloudflare. Email yang terkirim dua kali dengan ID sama tidak disimpan ganda.

Selama server mati, alamat tujuan tidak bisa ditanyakan, jadi semua email ditampung dulu. Setelah server hidup, email ke
alamat yang tidak terdaftar dibuang tanpa pemberitahuan ke pengirimnya.

| Folder | Isi |
|---|---|
| `worker/` | Cloudflare Worker (TypeScript) |
| `server/` | Server lokal (Rust): penerima email, akun dan hak akses, inbox API, pengelola tunnel |
| `web/` | UI (React + shadcn/ui), ikut tertanam di binary server |
| `deploy/docker/`, `install.sh` | Dua cara memasang rilis |
| `scripts/` | `init.sh` (kunci acak), `setup-domains.ts` (banyak domain) |
| `docs/` | Panduan memasang di server, status proyek |
| `assets/` | File asli logo dan favicon. Yang dipakai aplikasi ada di `web/public/` |

File berisi data pribadi tidak ikut git: `.env`, `config.toml`, `data/`, `worker/wrangler.jsonc`,
`worker/wrangler.akun*.jsonc`, `worker/targets*.json`, dan `HANDOFF.local.md`.
Contoh isinya ada di `config.example.toml` dan `worker/wrangler.example.jsonc`.

**Memasang di server Linux: ikuti [docs/pasang-di-server.md](docs/pasang-di-server.md).** Di bawah ini ringkasannya.

Melanjutkan pengembangan, termasuk dengan AI agent: mulai dari [AGENTS.md](AGENTS.md) dan [docs/handoff.md](docs/handoff.md).

## 1. Server lokal

| Cara | Mulai dengan |
|---|---|
| Docker | `deploy/docker/`: semua pengaturan di `.env`. SQLite bawaan, PostgreSQL dan S3 lain tinggal diisi |
| VM Ubuntu/Debian tanpa Docker | `install.sh`: pilih database dan penyimpanan, lalu lanjut sampai selesai |
| Docker dari kode | Perintah di bawah |

Dua cara pertama butuh rilis yang sudah diterbitkan. Langkahnya ada di [docs/pasang-di-server.md](docs/pasang-di-server.md).

```sh
./scripts/init.sh                  # membuat .env dan config.toml dengan kunci acak
docker compose up -d --build
```

Buka <http://localhost:8788>, lalu buat super admin dengan kode dari `data/setup-code.txt`. Wizard ini hanya bisa dipakai sekali.
Emailnya boleh di luar Mailto, karena domainmu baru ditambahkan setelah itu.

Setelah itu klik **Hubungkan domain pertamamu**. Mailto memandu dari Cloudflare sampai email pertama masuk; domain berikutnya tinggal beberapa
langkah, karena yang sudah beres dilewati. Selebihnya ada di **Kelola workspace**, di kiri bawah:

- **Ringkasan:** apakah email masuk dengan lancar, apa yang belum lengkap, dan bagian mana yang putus.
- **Workspace:** satu kartu per domain. Klik untuk pemantauan lengkapnya: email masuk, spam, penyimpanan, jalur, dan alamatnya. Tampilan **Peta** menunjukkan siapa membaca apa.
- **Jalur masuk:** tunnel dan akun Cloudflare. Tambah, ubah, sambungkan ulang, hentikan, lihat catatan, atau hapus.
- **Grup:** satu alamat yang dibaca beberapa orang, misalnya `tech@`.
- **Orang:** tulis namanya, emailnya dibuat otomatis. Alamat tambahan juga bisa langsung dibuat di situ.

Tombol **Baru** membuat orang, alamat, atau domain dari mana saja. ⌘K (Ctrl K) mencari email, orang, domain, dan perintah.

Aturannya:

- **Alamat:** email ke alamat yang tidak terdaftar ditolak. `nama+apa-saja@domain` masuk ke `nama@domain`.
  Domain baru juga harus diarahkan ke Worker di Cloudflare (langkah 4).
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

## 2. Tunnel

Di dashboard Cloudflare (Networking > Tunnels), buat tunnel dan tambahkan published application, misalnya
`mail-in.domainku.com` → `http://127.0.0.1:8787`. **Jangan** arahkan alamat ini ke port 8788; inbox
punya hostname sendiri.

Salin perintah pemasangan yang ditampilkan Cloudflare, lalu tempel di panduan **Hubungkan domain**. Mailto mengambil tokennya dan
menjalankan `cloudflared` sendiri. Isi juga alamat jalurnya, lalu klik **Tes jalur**.

Disarankan: lindungi hostname dengan Cloudflare Access, policy **Service Auth** memakai service token.

## 3. Worker

Lebih suka lewat dashboard, tanpa Wrangler? Ikuti [docs/cloudflare-manual.md](docs/cloudflare-manual.md), termasuk untuk akun kedua dan seterusnya.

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
- **Tanpa Wrangler:** ikuti [docs/cloudflare-manual.md](docs/cloudflare-manual.md). Buat ulang `worker/manual/worker.js` dengan
  `cd worker && bun run manual` setelah mengubah kode.
- **Backup:** database dan isi email, lihat [docs/pasang-di-server.md](docs/pasang-di-server.md). `docker compose down -v` menghapus semua email.
- **Tes:** `cd worker && bun test`, `cd server && cargo test && cargo build`, lalu `bun test tests` dari folder utama
- **Mengembangkan UI:** jalankan Compose, lalu `cd web && bun run dev`

## Tampilan dan PWA

- **Tampilan:** mode dan warnanya dipilih di **Akun saya > Bahasa & tampilan**. Warnanya ada di `web/src/index.css`, pilihannya disimpan per browser oleh `web/public/theme.js`.
- **Ikon:** `web/public/icons/` dan `web/public/favicon.ico`. `maskable-512.png` dan `apple-touch-icon.png` dibuat
  tanpa sudut transparan, karena Android dan iOS memotong sudutnya sendiri.
- **Pasang sebagai aplikasi:** hanya bisa dari `http://localhost` atau alamat HTTPS, bukan `http://IP-server`.
  Tidak ada service worker, jadi email tidak disimpan di browser untuk dibuka offline.

## Lisensi

[MIT](LICENSE)
