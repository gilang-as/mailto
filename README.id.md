<p align="center"><img src="web/public/icons/android-chrome-192x192.png" width="88" alt=""></p>
<h1 align="center">Mailto</h1>
<p align="center">Inbox terima-saja untuk semua domainmu, di server sendiri.<br>Cloudflare menerima emailnya. Servermu yang menyimpannya.</p>
<p align="center"><a href="README.md">English</a> · Bahasa Indonesia</p>

![Inbox Mailto dengan tiga domain di menu kiri, daftar email, dan satu email yang terbuka](docs/images/screenshots/inbox.png)

Mailto mengumpulkan email dari banyak domain, di banyak akun Cloudflare, ke satu inbox yang jalan di perangkatmu sendiri. Kamu tidak perlu mengurus mail server
atau membuka port. Kalau servermu mati, email menunggu di Cloudflare dan masuk setelah server hidup lagi.

Mailto **tidak bisa mengirim atau membalas**. Pakai untuk alamat yang cukup dibaca: `sales@`, `support@`, pendaftaran, tagihan, proyek sampingan.

> Aplikasinya tersedia dalam bahasa Inggris dan Indonesia. Bahasanya mengikuti browser, dan bisa diganti di **Akun saya > Bahasa & tampilan** atau di halaman masuk.

## Fitur

- **Banyak domain, satu inbox.** Kelompokkan domain per akun Cloudflare, dan pakai satu alamat seperti `sales@` bersama-sama.
- **Akun seperti di kantor.** Tidak ada pendaftaran. Admin menambah orang, dan alamat emailnya ikut dibuat.
- **Tiga peran.** Super admin, admin domain, dan user. Tiap orang hanya membaca alamat yang diberikan kepadanya.
- **Email tidak hilang.** Salinan di Cloudflare baru dihapus setelah servermu menyimpan emailnya di dua tempat.
- **Alamat yang tidak terdaftar ditolak** sebelum apa pun disimpan, dan ada batas harian supaya pemakaian tetap terkendali.
- **Grup.** Satu alamat seperti `tech@` atau `cs@` yang dibaca beberapa orang. Nama dan anggotanya bisa diubah kapan saja.
- **Pemantauan tiap domain:** email masuk, spam, ditolak, waktu sampai, jam ramai, penyimpanan, dan keadaan tiap bagian jalur emailnya.
- **Akses AI lewat MCP.** Tiap orang bisa membuat kunci supaya asisten AI dapat mencari dan membaca email miliknya sendiri, tidak lebih.
- **Verifikasi dua langkah,** wajib untuk admin yang masuk lewat internet.
- **SQLite atau PostgreSQL, RustFS atau S3 mana pun.** Dipasang dengan Docker atau langsung di VM.
- **Tag dan filter otomatis.** Tiap orang mengelompokkan emailnya sendiri menurut pengirim, alamat, atau kata. Tag bisa bertingkat, dan email baru langsung diberi tag saat masuk.
- **Skor spam dan aturan blokir.** Gambar dari luar tetap diblokir sampai kamu mengizinkannya.
- **Pemasangan dipandu.** Langkah Cloudflare satu per satu di dalam aplikasi, dengan ilustrasi bergerak dan kode Worker yang siap ditempel.
- Isi email dibersihkan, diisolasi, dan diketengahkan. Undangan acara, kontak, serta link YouTube atau Vimeo menjadi kartu; lampiran gambar, PDF, video, audio, dan teks bisa dilihat dulu. Unduh email aslinya, semua lampiran dalam satu zip, atau cetak ke PDF.
- **Detail** di tiap email: hasil SPF, DKIM, dan DMARC, perjalanan dengan jedanya, semua header yang bisa dicari, dan kode aslinya.
- Wajah bergerak sebagai avatar ([BoopFace](https://github.com/CX-ArtLab/BoopFace)): dibuatkan atau kamu atur sendiri, mengikuti kursor, dan bereaksi pada yang kamu lakukan. Tiap reaksinya bisa diganti atau dimatikan.
- Bahasa Inggris dan Indonesia, pintasan papan ketik, mode terang dan gelap tanpa warna atau dengan 6 warna, tampilan HP, dan bisa dipasang sebagai aplikasi.

## Screenshot

Gambarnya memakai aplikasi versi bahasa Inggris.

| Ringkasan | Workspace |
|---|---|
| ![Ringkasan: keadaan jalur email dan grafik 14 hari](docs/images/screenshots/overview.png) | ![Workspace: satu kartu per domain dengan grafik, spam, dan penyimpanan](docs/images/screenshots/workspace.png) |
| **Pemantauan satu domain** | **Grup** |
| ![Grafik email masuk, jam ramai, keamanan, dan penyimpanan](docs/images/screenshots/detail.png) | ![Alamat bersama dan anggotanya](docs/images/screenshots/groups.png) |
| **Peta siapa membaca apa** | **Orang** |
| ![Peta yang menghubungkan akun, domain, alamat, dan orang](docs/images/screenshots/map.png) | ![Daftar orang dengan peran dan alamatnya](docs/images/screenshots/people.png) |
| **Hubungkan domain** | **Jalur masuk** |
| ![Langkah terpandu untuk menghubungkan domain](docs/images/screenshots/connect.png) | ![Tunnel dan akun Cloudflare dengan tombol sambungkan ulang, ubah, hentikan, catatan, dan hapus](docs/images/screenshots/tunnels.png) |
| **Verifikasi dua langkah** | **Tema gelap** |
| ![Menyiapkan verifikasi dua langkah dengan kode QR](docs/images/screenshots/two-step.png) | ![Inbox dalam tema gelap](docs/images/screenshots/dark.png) |

<p align="center">
  <img src="docs/images/screenshots/phone-list.png" width="30%" alt="Daftar email di HP">
  <img src="docs/images/screenshots/phone-mail.png" width="30%" alt="Membaca email di HP">
  <img src="docs/images/screenshots/phone-overview.png" width="30%" alt="Ringkasan di HP">
</p>

Semua nama, domain, dan email di gambar hanya contoh.

## Cara kerjanya

![Email mengalir dari pengirim lewat Cloudflare Email Routing, Worker, dan Tunnel ke servermu, lalu disimpan di RustFS dan SQLite](docs/images/architecture.png)

```mermaid
flowchart LR
  A["Email datang"] --> B{"Alamat<br/>terdaftar?"}
  B -- "tidak" --> R["Tolak"]
  B -- "ya, atau server mati" --> C["Salinan di R2 dan D1"]
  C --> D{"Server<br/>bisa dihubungi?"}
  D -- "tidak, coba lagi tiap menit" --> C
  D -- "ya" --> E["Simpan email dan indeksnya"]
  E --> F["Konfirmasi, lalu hapus salinan"]
```

Selama servermu mati, Mailto tidak bisa memeriksa apakah suatu alamat ada, jadi semua email diterima dulu. Setelah server hidup, email ke alamat yang tidak
terdaftar dibuang tanpa pemberitahuan ke pengirimnya.

| Folder | Isi |
|---|---|
| `worker/` | Cloudflare Worker dalam TypeScript: batas, blokir, antrean, pengiriman |
| `server/` | Server Rust: penerima email, akun dan hak akses, API inbox, pengelola tunnel |
| `web/` | Antarmuka React dan shadcn/ui, tertanam di binary server |
| `tests/` | Tes HTTP terhadap server sungguhan |
| `deploy/docker/`, `install.sh` | Dua cara memasang rilis |
| `scripts/` | `init.sh` membuat kunci acak, `setup-domains.ts` mengatur banyak domain |

## Mulai memakai

Kamu butuh satu server dan satu akun Cloudflare dengan minimal satu domain. Cloudflare meminta metode pembayaran untuk mengaktifkan R2. Batas di Worker membantu
supaya tetap di dalam kuota gratis, tetapi periksa juga pemakaianmu sendiri.

### 1. Jalankan server

Pilih salah satu. Dua cara pertama dimulai dengan SQLite dan RustFS, yang cocok untuk kebanyakan orang.

<details open>
<summary><b>Docker</b></summary>

```sh
mkdir mailto && cd mailto
curl -fsSL https://github.com/gilang-as/mailto/releases/latest/download/mailto-docker.tar.gz | tar xz
sh init.sh                         # membuat .env dengan kunci acak
docker compose up -d
docker compose exec mailto cat /data/setup-code.txt   # kode sekali pakai untuk admin pertama
```

Semua pengaturan ada di `.env`:

| Yang kamu mau | Yang diubah |
|---|---|
| PostgreSQL bawaan | `COMPOSE_PROFILES=rustfs,postgres`, dan hapus tanda komentar di `MAILTO_DATABASE_URL` yang pertama |
| PostgreSQL milikmu | `MAILTO_DATABASE_URL=postgres://user:password@host:5432/nama?sslmode=require` |
| S3 milikmu | Hapus `rustfs` dari `COMPOSE_PROFILES`, lalu isi `MAILTO_S3_ENDPOINT`, `_REGION`, `_BUCKET`, `_ACCESS_KEY`, dan `_SECRET_KEY` |

</details>

<details>
<summary><b>VM Ubuntu atau Debian, tanpa Docker</b></summary>

```sh
curl -fsSL https://github.com/gilang-as/mailto/releases/latest/download/install.sh | sudo bash
```

Pilih database (SQLite, PostgreSQL di server ini, atau milikmu) dan penyimpanan (RustFS atau S3 milikmu), lalu konfirmasi. Jalankan perintah yang sama lagi untuk memperbarui.

</details>

<details>
<summary><b>Docker, build dari kode</b></summary>

```sh
git clone https://github.com/gilang-as/mailto.git && cd mailto
./scripts/init.sh                  # membuat .env dan config.toml dengan kunci acak
docker compose up -d --build       # build pertama butuh beberapa menit
cat data/setup-code.txt
```

</details>

Buka <http://localhost:8788>, lalu buat super admin. Halaman ini hanya bisa dipakai sekali. Kalau servernya jauh, teruskan dulu port-nya:
`ssh -N -L 8788:127.0.0.1:8788 user@server`.

### 2. Hubungkan domain

Klik **Hubungkan domain pertamamu**. Aplikasinya memandu tiap langkah dan menyiapkan isian yang perlu ditempel:

| Langkah | Di Cloudflare | Seberapa sering |
|---|---|---|
| Tunnel | Buat tunnel. Tempel perintah pemasangannya ke Mailto, **jangan dijalankan** | Sekali per akun Cloudflare |
| Akun | Buat VPC Service ke `localhost:8787`, bucket R2 kosong, database D1 kosong, dan Worker, lalu tempel kode yang disiapkan Mailto | Sekali per akun Cloudflare |
| Domain | Aktifkan Email Routing dan arahkan catch-all ke Worker | Sekali per domain |

VPC Service adalah jalur privat: Worker mencapai servermu lewat tunnel, dan tunnel itu **tidak punya alamat publik**. Di Cloudflare,
[Workers VPC](https://developers.cloudflare.com/workers-vpc/) masih beta dan gratis selama beta. Kalau lebih suka alamat publik, pilih **Pakai alamat publik saja** di panduan, lalu
arahkan `mail-in.domainku.com` ke `http://127.0.0.1:8787`. Yang menjawab di sana hanya pengiriman email, dan harus dengan secret; inbox-mu tidak ikut terbuka. Satu tunnel lalu bisa dipakai beberapa akun.

Daftarkan alamat-alamatmu di Mailto sebelum menyalakan catch-all, karena email ke alamat yang tidak terdaftar ditolak.
Mengganti MX suatu domain memindahkan **semua** emailnya, jadi jangan lakukan di domain yang masih memakai layanan email lain.

<details>
<summary>Memasang Worker dengan Wrangler, bukan lewat dashboard</summary>

```sh
cd worker && bun install
cp wrangler.example.jsonc wrangler.jsonc
bunx wrangler login
bunx wrangler r2 bucket create mailto-pending
bunx wrangler d1 create mailto-queue                # salin database_id ke wrangler.jsonc
bunx wrangler deploy
bunx wrangler secret put TARGETS
```

`TARGETS` berupa daftar JSON, dicoba dari atas ke bawah. Alamat dan secret-nya ada di kode yang disiapkan Mailto, di baris `BUILT_IN`:

```json
[{ "url": "https://mail-in.domainku.com/ingest", "secret": "..." }]
```

Untuk jalur privat, tambahkan VPC Service sebagai `MAILTO` di `wrangler.jsonc` dan pakai `{ "url": "http://mailto.internal/ingest", "vpc": true, "secret": "..." }`.
Kalau hostname-nya kamu lindungi dengan Cloudflare Access, tambahkan `accessClientId` dan `accessClientSecret`.
Untuk akun Cloudflare lain, pakai file konfigurasi kedua dan tambahkan `-c wrangler.akun2.jsonc` di setiap perintah.

</details>

### 3. Baca email dari mana saja (opsional)

Nyalakan verifikasi dua langkah di **Akun saya > Keamanan**. Lalu tambahkan hostname kedua ke tunnel yang sama di Cloudflare: `inbox.domainku.com` ke
`http://127.0.0.1:8788`. Itu saja. Untuk menutupnya lagi, hapus hostname-nya.

### 4. Izinkan asisten AI membaca emailmu (opsional)

Buat kunci di **Akun saya > Akses AI**. Halaman itu menampilkan alamatnya dan perintah siap pakai untuk Claude Code. Aplikasi lain harus mendukung server MCP lewat HTTP dengan
header `Authorization`. Aksesnya hanya membaca, terbatas pada email yang bisa kamu baca, dan bisa dicabut kapan saja. Email yang dibaca asisten dikirim ke layanan AI yang kamu pakai.

## Keamanan

- Password di-hash dengan Argon2. Sesi, undangan, dan secret akun hanya disimpan sebagai hash.
- Token tunnel dan rahasia dua langkah dienkripsi dengan kunci turunan dari secret key S3, jadi salinan database saja tidak membocorkannya.
- Hak akses diperiksa di server untuk daftar, pencarian, email asli, dan lampiran.
- Email HTML ditampilkan di bingkai terisolasi tanpa script. Hanya gambar, PDF, video, audio, dan teks yang bisa dilihat; lampiran lain hanya bisa diunduh.
- Port penerima email tidak pernah menampilkan inbox, dan percobaan masuk dibatasi.
- Email disimpan **tanpa enkripsi** di servermu. Pakai enkripsi disk kalau perlu, dan ingat bahwa admin bisa memindahkan alamat ke orang lain. Perubahan itu tercatat di Aktivitas.

HP dan kode cadangan hilang, padahal kamu satu-satunya super admin? Jalankan ini di server:

```sh
docker compose run --rm mailto mailto-server /etc/mailto/config.toml reset-2fa kamu@domainku.com   # Docker
sudo mailto reset-2fa kamu@domainku.com                                                          # install.sh
```

Menemukan celah keamanan? Lihat [SECURITY.md](SECURITY.md).

## Pemeliharaan

- **Memperbarui:** **Kelola workspace > Pembaruan** menampilkan versimu dan apakah ada yang lebih baru. Di Docker, buat cadangan dulu, lalu jalankan `docker compose pull && docker compose up -d`. Di VM, tekan **Perbarui sekarang** di sana atau jalankan `sudo mailto update`: database di server itu dicadangkan dulu, dan versi lama dipasang lagi kalau yang baru tidak jalan. Perbarui server sebelum Worker.
- **Mencadangkan:** database, isi email, dan pengaturannya. Dengan `install.sh`, letaknya di `/etc/mailto`, `/var/lib/mailto`, dan `/var/lib/mailto-rustfs`; hentikan
  `mailto` dan `mailto-rustfs` sebelum menyalinnya. Dengan Docker, simpan `.env` dan jalankan perintah di bawah. Tambahkan `postgres_data` kalau memakai PostgreSQL bawaan, dan pakai
  `pg_dump` untuk PostgreSQL lain. Email baru menunggu di Cloudflare selama itu.

  ```sh
  docker compose stop
  for v in mailto_data rustfs_data; do docker run --rm -v mailto_$v:/v:ro -v "$PWD":/b alpine tar czf /b/$v.tgz -C /v .; done
  docker compose start
  ```
- **Jangan pernah menjalankan `docker compose down -v`.** Perintah itu menghapus semua email.
- **Batas:** tambahkan variabel seperti `MAX_EMAILS_PER_DAY` di Worker. Bawaannya 25 MB per email dan 3000 email per hari.

## Pengembangan

Kamu butuh [Bun](https://bun.sh) dan Rust. Build web dulu, karena hasilnya ditanam di server.

```sh
(cd web && bun install && bun run build && bun run lint)
(cd server && cargo test && cargo build) && bun test tests   # juga memeriksa terjemahan yang terlewat
(cd worker && bun install && bun test && bun run typecheck)
```

Lihat [CONTRIBUTING.md](CONTRIBUTING.md).

## Lisensi

[MIT](LICENSE) © 2026-2027 [Gilang Adi S](https://github.com/gilang-as) · [apps.gilang.dev](https://apps.gilang.dev)
