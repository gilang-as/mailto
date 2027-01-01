# Rancangan: Mailto sebagai email workspace

Status: **akun, peran, serta tunnel dan secret dari Pengaturan selesai; pemasangan Cloudflare otomatis masih usulan.** Ditulis 1 Januari 2027 dari kode di commit `9d7aa1b` dan dokumentasi resmi Cloudflare. Belum
ada satu pun panggilan API di bawah yang dicoba ke akun sungguhan; daftarnya ada di [Yang harus dicoba dulu](#yang-harus-dicoba-dulu).

## Tujuan

1. Seperti Google Workspace: admin membuatkan akun, satu akun punya satu email utama, dan bisa diberi email tambahan, juga di domain
   lain. Tidak ada pendaftaran. Semua tindakan mengikuti hak akses.
2. Cukup **sekali deploy**, lalu membuat super admin di browser. Tunnel, akun Cloudflare, domain, dan user ditambah lewat UI, tanpa
   mengedit file, tanpa Wrangler, dan tanpa restart.

Mailto tetap hanya menerima email.

## Kesimpulan

**Keduanya bisa dibuat.** Dengan jalur token API, yang tetap dilakukan di luar Mailto hanya empat hal:

| Di luar UI Mailto | Seberapa sering | Kenapa |
|---|---|---|
| Membuat token API di Cloudflare, lalu menempelnya | Sekali per akun Cloudflare | Token pertama hanya bisa dibuat pemilik akun |
| Mengaktifkan R2 (checkout di dashboard) | Sekali per akun Cloudflare | R2 butuh langganan, walau ada kuota gratis |
| Mengarahkan nameserver domain ke Cloudflare | Sekali per domain yang belum di Cloudflare | Dilakukan di tempat membeli domain |
| Memperbarui versi Mailto | Tiap versi baru | Mengganti program yang sedang jalan |

## Cloudflare: manual dulu, otomatis sebagai pilihan

Keputusan pemilik proyek: **jalur utama untuk Cloudflare adalah manual**, dengan tutorial [cloudflare-manual.md](cloudflare-manual.md). Jalur
otomatis tetap dicatat di sini karena secara teknis bisa.

| Cara | Yang dikerjakan manual | Risiko | Kesimpulan |
|---|---|---|---|
| **Manual lewat dashboard** | Semua langkah, sekitar 15 per akun | Salah ketik; Worker diperbarui satu per satu di tiap akun | **Dipakai** |
| **Tombol "Deploy to Cloudflare"** | Klik, isi `TARGETS`, lalu tunnel dan catch-all tetap manual | Mailto tidak memegang token. Repo harus publik, dan kodenya disalin ke GitHub pemilik akun | Bisa menyusul setelah repo publik |
| **Token API** | Membuat token dan mengaktifkan R2 | Mailto memegang token yang bisa mengubah DNS dan email semua domain | Bisa, hanya kalau akunnya banyak atau sering berubah |

Yang tetap dibuat walau Cloudflare manual: tunnel dan secret akun diatur dari Console, tanpa mengedit `config.toml` dan tanpa restart. Console
juga menampilkan isi `TARGETS` yang siap disalin dan menandai akun yang belum pernah mengirim email.

Tombol "Deploy to Cloudflare" membuat R2 dan D1 sendiri dari konfigurasi Wrangler dan bisa menanyakan secret. Yang harus disiapkan:
`wrangler.jsonc` tanpa data pribadi di repo, `.dev.vars.example` berisi `TARGETS`, dan perintah deploy yang juga menjalankan migrasi D1.

## Alur yang dituju

**Pertama kali**

1. Jalankan `./scripts/init.sh` dan `docker compose up -d` (nanti juga `install.sh` untuk VM).
2. Buka `http://localhost:8788`. Di server jauh, lewat `ssh -L 8788:127.0.0.1:8788 user@server`, karena belum ada tunnel.
3. Masukkan kode setup, lalu buat super admin. Halaman ini tertutup selamanya setelah itu.

**Menghubungkan akun Cloudflare**: manual lewat tutorial. Kalau jalur token API dibuat (Console > Cloudflare > Hubungkan akun):

1. Klik tombol ke halaman pembuatan token dengan izin yang sudah terisi, buat token, lalu tempel.
2. Mailto memeriksa token, izin yang kurang, dan apakah R2 sudah aktif.
3. Mailto menampilkan apa yang akan dibuat. Setelah disetujui: R2, D1, Worker, jadwal, dan secret. Untuk akun pertama juga tunnel
   beserta alamat HTTPS untuk inbox.

**Menambah domain**: daftarkan di Console, lalu aktifkan catch-all lewat tutorial. Kalau jalur token API dibuat:

1. Pilih domain dari daftar domain di akun yang terhubung.
2. Mailto memeriksa MX dan catch-all. Kalau masih dipakai layanan email lain, muncul peringatan dan tidak ada yang diubah sebelum
   disetujui.
3. Email Routing diaktifkan dan catch-all diarahkan ke Worker.

**Menambah orang** (Baru > Orang): nama, email utama yang dibuat otomatis, alamat tambahan, peran, lalu link undangan atau password sementara.

## Bagian 1: akun dan hak akses

### Model

| Hal | Sekarang | Nanti |
|---|---|---|
| Login | Username bebas | Email utama |
| Membuat akun | User dan alamat dibuat terpisah | Sekaligus dalam satu formulir |
| Aktivasi | Link undangan 7 hari | Link undangan, **atau** password sementara yang wajib diganti |
| Alamat lain | `address_users` | Sama, disebut "email tambahan" |
| Satu alamat untuk beberapa orang | Bisa | Tetap bisa, disebut "email bersama", misalnya `sales@`. Email utama tidak bisa dibagi |
| Inbox | Disaring per domain | Disaring per alamat juga |

Super admin boleh login dengan email dari luar Mailto. Ini perlu karena saat wizard dibuka belum ada domain sama sekali, dan supaya ia
tetap bisa masuk walau domainnya dihapus.

### Peran

| Tindakan | Super admin | Admin domain | User |
|---|---|---|---|
| Membaca email di alamat miliknya | Ya | Ya | Ya |
| Membuat email tambahan untuk diri sendiri | Ya | Di domainnya | Kalau diizinkan, per domain dan dengan batas jumlah |
| Membuat, menonaktifkan, dan mereset user | Semua | Hanya di domainnya | - |
| Mengatur alamat | Semua | Hanya di domainnya | - |
| Blokir yang berlaku untuk semua | Ya | - | - |
| Menambah domain | Ya | - | - |
| Tunnel dan akun Cloudflare | Ya | - | - |
| Mengangkat admin | Ya | - | - |

Tiga peran ditambah izin per domain sudah mencakup kebutuhan di atas. Peran buatan sendiri dengan puluhan centang bisa menyusul kalau
ternyata diperlukan.

Aturan yang wajib diperiksa di server:

- Admin domain hanya bisa mereset password, mengubah, atau menghapus user yang **semua** alamatnya ada di domainnya. Tanpa aturan ini, ia
  bisa mengambil alih user yang juga punya email di domain lain.
- Admin domain tidak bisa mengubah super admin atau admin lain, dan tidak bisa memberi izin yang tidak ia punya.
- Selalu ada minimal satu super admin aktif.
- Selama password sementara belum diganti, sesi hanya bisa dipakai untuk mengganti password.

**Privasi.** Admin tidak otomatis melihat email orang lain, tetapi ini bukan jaminan mutlak: siapa pun yang bisa mengatur alamat bisa memasang
alamat itu ke akunnya sendiri, dan yang bisa mereset password bisa masuk sebagai user itu. Karena itu perlu **catatan aktivitas** untuk
perubahan alamat, reset password, dan perubahan peran.

### Perubahan database (skema versi 3)

- `users`: `username` menjadi `login` (email utama), `admin` menjadi `role` (`super`, `admin`, `user`), dan tambah `temp_until`, batas waktu
  password sementara. Email utama tidak butuh kolom sendiri: ia adalah alamat yang sama dengan `login`.
- `admin_domains (user_id, domain)`: domain yang dikelola admin domain.
- `audit (at, actor, action, target, detail)`: catatan aktivitas. Nama disimpan sebagai teks supaya tetap ada setelah user dihapus.
- Migrasi: admin lama menjadi super admin. Username lama tetap bisa dipakai login sampai email utamanya dipilih.

## Bagian 2: semuanya lewat UI

### Yang bisa diotomatiskan dengan token API

Semua di bawah `https://api.cloudflare.com/client/v4`.

| Langkah | Endpoint | Izin token |
|---|---|---|
| Periksa token akun | `GET /accounts/{id}/tokens/verify` | - |
| Daftar domain | `GET /zones` | Zone Read |
| Buat tunnel, dapat token-nya | `POST /accounts/{id}/cfd_tunnel` | Cloudflare Tunnel Edit |
| Arahkan hostname ke port | `PUT /accounts/{id}/cfd_tunnel/{tunnel}/configurations` | Cloudflare Tunnel Edit |
| CNAME ke `<tunnel>.cfargotunnel.com` | `POST /zones/{zone}/dns_records` | DNS Edit |
| Buat bucket | `POST /accounts/{id}/r2/buckets` | Workers R2 Storage Edit |
| Buat database, jalankan migrasi | `POST /accounts/{id}/d1/database`, lalu `/{db}/query` | D1 Edit |
| Pasang Worker, binding, dan `TARGETS` | `PUT /accounts/{id}/workers/scripts/{nama}` | Workers Scripts Edit |
| Jadwal cron | `PUT /accounts/{id}/workers/scripts/{nama}/schedules` | Workers Scripts Edit |
| Aktifkan Email Routing, pasang MX dan SPF | `POST /zones/{zone}/email/routing/dns` | Zone Settings Edit |
| Catch-all ke Worker | `PUT /zones/{zone}/email/routing/rules/catch_all` | Email Routing Rules Edit |

Catatan:

- Endpoint pasang Worker ditandai *legacy* di referensi API, tetapi panduan Cloudflare masih menyebutnya API yang stabil dan penggantinya
  masih beta. Pakai yang stabil, dan taruh semua panggilan di satu modul supaya mudah diganti.
- `scripts/setup-domains.ts` memakai `POST .../email/routing/enable`, yang **tidak ada lagi di referensi API**. Gantinya
  `.../email/routing/dns`. Perbaiki sebelum skrip itu dipakai lagi.
- Kode Worker ditanam ke binary server dari `worker/manual/worker.js`. Server jadi tahu kalau Worker di Cloudflare lebih lama, dan bisa menawarkan
  tombol "Perbarui". Urutan "server dulu, baru Worker" otomatis terjaga.
- Paket gratis Cloudflare membatasi 10 database D1 per akun; Mailto memakai satu. Catch-all hanya untuk domain utama, bukan
  subdomain.

### Token API

- Pakai **token akun** (awalan `cfat_`), bukan token user: tidak terikat ke satu orang dan hanya berlaku untuk satu akun. Tabel dukungan Cloudflare
  mencakup Workers, R2, D1, DNS, Tunnels, dan Email Service.
- Halaman pembuatan token bisa dibuka lewat URL dengan izin yang sudah terpilih, memakai ID izin.
- Pemilik bisa membatasi token ke domain tertentu dan ke IP server.
- Di UI tersedia pilihan **"jangan simpan token"**: dipakai sekali untuk pemasangan, lalu dibuang. Akibatnya token diminta lagi saat menambah
  domain atau memperbarui Worker.

### Perubahan di server

| Bagian | Sekarang | Nanti |
|---|---|---|
| `tunnel.rs` | Daftar menurut ID; satu tunnel bisa ditambah, dihentikan, atau diganti token-nya selagi jalan | (selesai) |
| `ingest.rs` | Akun dicari di database dari hash secret | (selesai) |
| `ui.allowed_hosts` | Dari `config.toml` | Ditambah hostname yang dibuat dari UI |
| `config.toml` | Hanya S3 dan port; kunci enkripsi diturunkan dari kunci S3 | (selesai) |
| Modul baru | - | `cloudflare.rs`, butuh HTTP client |

Skema versi 5 sudah punya `tunnels` dan `sources`, dan tiap domain tercatat di akunnya. Jalur otomatis butuh tabel tambahan `cf_accounts` dan `setup_steps`.

Satu tunnel cukup untuk semua akun Cloudflare, karena Worker mengirim lewat HTTPS biasa. Tunnel tambahan hanya untuk cadangan.

### Aturan pemasangan

- **Bisa diulang.** Tiap langkah dicatat. Kalau gagal di tengah, lanjut dari langkah itu, tidak membuat bucket atau database kedua.
- **Tidak menyentuh milik orang lain.** Mengatur hostname tunnel mengganti *seluruh* daftar hostname di tunnel itu, jadi Mailto hanya mengubah
  tunnel yang ia buat sendiri. Record DNS, MX, dan catch-all yang sudah ada tidak ditimpa tanpa persetujuan.
- **Memakai yang sudah ada.** Akun yang dipasang manual dikenali dari nama Worker, bucket, dan database, lalu diteruskan tanpa kehilangan antrean.
  Selama pergantian, server menerima secret lama dan baru.
- **Melepas akun** mematikan catch-all dulu, menunggu antrean kosong, baru menawarkan menghapus Worker, R2, dan D1.
- **Jalur manual tetap ada** untuk yang tidak mau memberi token: Mailto menampilkan secret, isi `TARGETS`, dan langkahnya.

### Keamanan

Setelah ini, akun super admin bisa mengubah DNS dan email semua domain. Karena itu:

- Token API dan token tunnel dienkripsi di SQLite; secret akun hanya disimpan sebagai hash. Kuncinya diturunkan dari kunci S3 di `config.toml`, supaya
  salinan backup database saja tidak cukup untuk membukanya. Kalau server-nya sendiri diambil alih, enkripsi ini tidak menolong.
- (Belum dibuat) Password diminta lagi sebelum mengubah Cloudflare, tunnel, atau peran.
- Verifikasi dua langkah (TOTP) wajib bagi super admin sebelum inbox dibuka ke internet, dan bagi semua admin yang masuk dari internet.
- Port ingest dan port inbox tetap terpisah, dengan hostname berbeda.

## Yang harus dicoba dulu

Dengan satu akun Cloudflare percobaan dan satu domain yang tidak dipakai:

1. Apakah URL token dengan ID izin mengisi semua izin yang diperlukan, terutama Cloudflare Tunnel dan Email Routing Rules.
2. Apakah token akun diterima oleh semua endpoint Email Routing.
3. Apakah API bucket menjawab kode `10042` (*NotEntitled*) kalau R2 belum aktif, seperti di dokumentasi S3-nya.
4. Apakah binding D1, R2, `TARGETS`, dan handler email jalan kalau Worker dipasang lewat API, bukan Wrangler.
5. Apakah memasang ulang Worker mempertahankan jadwal cron.

Kalau salah satu gagal, langkah itu memakai jalur manual. Bagian lainnya tetap bisa jalan.

## Urutan pengerjaan

| Tahap | Isi | Kenapa di urutan ini |
|---|---|---|
| 2 | Akun seperti workspace: email utama, password sementara, tiga peran, catatan aktivitas | Halaman Cloudflare butuh peran super admin |
| 3 | Tunnel dan source dari UI, enkripsi, jalur manual | Setelah ini `config.toml` tidak perlu diedit lagi |
| 4 | TOTP, inbox lewat HTTPS publik | Sebelum dibuka ke internet |
| 5 | `install.sh` untuk VM | Cara pasangnya sudah tidak berubah lagi |
| Pilihan | Tombol "Deploy to Cloudflare" atau token API, diawali percobaan di atas | Hanya kalau cara manual terasa merepotkan |

Tiap tahap bisa dipasang sendiri-sendiri, dan instalasi yang ada tetap jalan di setiap tahap.

## Keputusan yang masih terbuka

| Pertanyaan | Saran |
|---|---|
| Token API disimpan atau diminta tiap kali? (kalau jalur itu dibuat) | Disimpan terenkripsi, dengan pilihan "jangan simpan" |
| Admin domain boleh membuat user sendiri? | Ya, hanya di domainnya |
| Aktivasi lewat undangan atau password sementara? | Keduanya, admin yang memilih |

## Sumber

- [Membuat tunnel lewat API](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel-api/)
- [Token akun](https://developers.cloudflare.com/fundamentals/api/get-started/account-owned-tokens/) dan [URL pembuatan token](https://developers.cloudflare.com/fundamentals/api/how-to/account-owned-token-template/)
- [Memasang Worker lewat API](https://developers.cloudflare.com/workers/platform/infrastructure-as-code/) dan [metadata-nya](https://developers.cloudflare.com/workers/configuration/multipart-upload-metadata/)
- [Email Routing API](https://developers.cloudflare.com/api/resources/email_routing/), [subdomain](https://developers.cloudflare.com/email-service/configuration/subdomains/)
- [Tombol Deploy to Cloudflare](https://developers.cloudflare.com/workers/platform/deploy-buttons/)
- [Langganan R2](https://developers.cloudflare.com/r2/get-started/), [batas D1](https://developers.cloudflare.com/d1/platform/limits/)
