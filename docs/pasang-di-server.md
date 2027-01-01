# Memasang Mailto di server

Ganti `user@server` dan `domainku.com` dengan milikmu. Server tidak perlu IP publik atau port masuk yang terbuka; `cloudflared` hanya butuh
koneksi **keluar** ke port 7844.

| Cara | Cocok untuk | Yang dipasang |
|---|---|---|
| [A. `install.sh`](#a-langsung-di-server) | VM atau mini PC dengan Ubuntu/Debian | Program biasa dengan systemd, tanpa Docker |
| [B. Docker](#b-docker) | Server yang sudah memakai Docker | Satu Compose, semua pengaturan di `.env` |
| [C. Docker dari kode](#c-docker-dari-kode) | Yang mengubah kodenya sendiri | Image dibuat di servermu |

Semuanya bisa memakai dua jenis database dan dua jenis penyimpanan:

| | Bawaan | Pilihan lain |
|---|---|---|
| **Database:** daftar email, akun, pengaturan | SQLite, satu file | PostgreSQL, dipasangkan atau yang sudah kamu punya |
| **Penyimpanan:** isi email dan lampiran | RustFS di server yang sama | S3 apa pun: AWS, Cloudflare R2, MinIO |

Ragu? Pakai bawaannya.

> Cara A dan B mengunduh paket dari halaman **Releases** di GitHub. Selama belum ada rilis, pakai cara C, atau buat paketnya sendiri seperti di
> bagian [Membuat paket sendiri](#membuat-paket-sendiri).

## A. Langsung di server

```sh
curl -fsSL https://github.com/gilang-as/mailto/releases/latest/download/install.sh | sudo bash
```

Jawab tiga pertanyaan (database, penyimpanan, dari mana inbox dibuka), lalu pilih **Pasang sekarang**. Di akhir muncul alamat inbox dan kode untuk membuat admin.

| | Letaknya |
|---|---|
| Pengaturan dan kunci | `/etc/mailto/mailto.env`. Setelah diubah: `sudo systemctl restart mailto` |
| Database | `/var/lib/mailto/mail.db` (SQLite) |
| Isi email | `/var/lib/mailto-rustfs` (RustFS) |
| Catatan | `sudo journalctl -u mailto` |

**Update:** jalankan perintah yang sama lagi. Programnya diganti, database SQLite dicadangkan ke `/var/lib/mailto/backup/`, pengaturan tidak berubah.
Kalau memakai PostgreSQL, cadangkan dulu dengan `pg_dump`.

**Tanpa pertanyaan**, misalnya untuk otomatisasi:

```sh
sudo MAILTO_DB=postgres MAILTO_STORAGE=rustfs MAILTO_LISTEN=127.0.0.1:8788 ./install.sh --yes
```

**Melepas:** `sudo systemctl disable --now mailto mailto-rustfs`. Email tetap ada sampai dua folder di atas kamu hapus sendiri.

## B. Docker

```sh
mkdir mailto && cd mailto
curl -fsSL https://github.com/gilang-as/mailto/releases/latest/download/mailto-docker.tar.gz | tar xz
sh init.sh                # membuat .env dengan kunci acak
docker compose up -d
docker compose exec mailto cat /data/setup-code.txt
```

Semua pengaturan ada di `.env`. Setelah diubah, jalankan `docker compose up -d`.

| Mau | Ubah di `.env` |
|---|---|
| SQLite + RustFS | Tidak ada, ini bawaannya |
| PostgreSQL ikut dijalankan | `COMPOSE_PROFILES=rustfs,postgres` dan buka baris `MAILTO_DATABASE_URL` yang pertama |
| PostgreSQL milikmu | `MAILTO_DATABASE_URL=postgres://user:password@host:5432/nama?sslmode=require` |
| S3 milikmu | Hapus `rustfs` dari `COMPOSE_PROFILES`, lalu isi `MAILTO_S3_ENDPOINT`, `_REGION`, `_BUCKET`, `_ACCESS_KEY`, `_SECRET_KEY` |
| Dibuka dari jaringan | `MAILTO_PORT=8788`. Tanpa enkripsi, jadi hanya untuk jaringan yang dipercaya |

**Update:** `docker compose pull && docker compose up -d`.

**Backup:** hentikan dulu, supaya isinya tidak berubah di tengah jalan. Email baru menunggu di Cloudflare.

```sh
docker compose stop
for v in mailto_data rustfs_data; do docker run --rm -v mailto_$v:/v:ro -v "$PWD":/b alpine tar czf /b/$v.tgz -C /v .; done
docker compose start
```

Simpan juga `.env`. Kalau memakai PostgreSQL bawaan, tambahkan `postgres_data`. **`docker compose down -v` menghapus semua email.**

## C. Docker dari kode

```sh
git clone https://github.com/gilang-as/mailto.git && cd mailto
./scripts/init.sh                  # membuat .env dan config.toml dengan kunci acak
docker compose up -d --build       # beberapa menit pada build pertama
cat data/setup-code.txt
```

Pengaturannya di `config.toml`, database di `data/`, isi email di volume `mailto_rustfs_data`. Variabel `MAILTO_*` dari cara B juga berlaku dan menang dari
`config.toml`.

**Update:** cadangkan dulu, lalu `git pull && docker compose up -d --build`.

```sh
docker compose stop
sudo tar czf ~/mailto-backup.tgz data .env config.toml -C "$(docker volume inspect -f '{{.Mountpoint}}' mailto_rustfs_data)/.." _data
docker compose start
```

## Membuka inbox pertama kali

Dari komputermu, lalu buka <http://localhost:8788>:

```sh
ssh -N -L 8788:127.0.0.1:8788 user@server
```

Buat super admin dengan kode tadi, lalu klik **Hubungkan domain pertamamu**. Langkah Cloudflare-nya juga ada di [cloudflare-manual.md](cloudflare-manual.md).
Supaya inbox bisa dibuka dari mana saja, ikuti bagian D di file yang sama.

Daftarkan alamat emailmu sebelum email sungguhan diarahkan ke sini: setelah admin dibuat, email ke alamat yang belum terdaftar ditolak.

## Pindah dari SQLite ke PostgreSQL

Sediakan database kosong, isi `MAILTO_DATABASE_URL`, hentikan Mailto, lalu salin isinya sekali. File SQLite lama tidak dihapus.

| Cara | Perintah |
|---|---|
| A | `sudo systemctl stop mailto && sudo mailto import-sqlite && sudo systemctl start mailto` |
| B | `docker compose stop mailto && docker compose run --rm mailto mailto-server /etc/mailto/config.toml import-sqlite && docker compose up -d` |

Mengganti penyimpanan S3 tidak memindahkan isi email: salin dulu seluruh bucket dengan alat S3. Token tunnel dikunci dengan secret key S3, jadi kalau kuncinya berganti,
token ditempel ulang di **Jalur masuk**.

## Kunci tunnel dengan Access (pilihan)

Tanpa langkah ini jalurnya tetap dilindungi secret. Access menolak permintaan asing sejak di Cloudflare.

1. **Zero Trust > Access controls > Service credentials > Service Tokens > Create Service Token**. Secret-nya hanya tampil sekali. **Catat masa berlakunya**: kalau
   habis, email menumpuk di Cloudflare sampai token diganti.
2. **Access controls > Applications > Create new application > Self-hosted and private**, isi `mail-in.domainku.com`.
3. Tambahkan policy dengan action **Service Auth** yang mengizinkan service token tadi.
4. Di Worker, **Settings > Variables and Secrets**, tambahkan Secret `TARGETS`. Alamat dan secret-nya sama dengan yang ada di kode Worker, di baris `BUILT_IN`:

   ```json
   [{"url":"https://mail-in.domainku.com/ingest","secret":"SECRET","accessClientId":"ID","accessClientSecret":"SECRET_ACCESS"}]
   ```

## Worker dan domain lewat terminal (pilihan)

Lewat dashboard lebih sederhana. Cara ini untuk yang mengurus banyak domain sekaligus, dari komputer dengan [Bun](https://bun.sh):

```sh
cd mailto/worker && bun install
cp wrangler.example.jsonc wrangler.jsonc
bunx wrangler login
bunx wrangler r2 bucket create mailto-pending
bunx wrangler d1 create mailto-queue            # salin database_id ke wrangler.jsonc
bunx wrangler deploy
bunx wrangler secret put TARGETS                # JSON satu baris seperti di atas, tanpa accessClient kalau tidak memakai Access
```

Untuk domain, buat API token dengan izin zone: Zone Read, DNS Edit, Zone Settings Edit, Email Routing Rules Edit. Lalu dari folder `mailto`:

```sh
export CLOUDFLARE_API_TOKEN=...
bun scripts/setup-domains.ts domain-percobaan.com            # rencana saja
bun scripts/setup-domains.ts domain-percobaan.com --apply    # MX domain ini pindah ke Cloudflare
```

Kalau berhasil, pasang ke domain lain, atau semuanya dengan `--all`.

## Membuat paket sendiri

Di komputer dengan Docker dan prosesor yang sama dengan servernya:

```sh
docker build --target paket --output paket .
scp -r paket install.sh user@server:
ssh -t user@server sudo ./install.sh --from paket
```

Untuk merilis, push tag `vX.Y.Z`. GitHub Actions membuat paket dan image untuk amd64 dan arm64.

## Kalau ada masalah

| Gejala | Periksa |
|---|---|
| `penyimpanan S3 belum siap` | RustFS belum jalan, atau alamat dan kunci S3 salah |
| `tidak bisa memakai Postgres` | Alamat, password, dan `sslmode`. Database harus UTF-8 |
| Jalur terputus | **Jalur masuk > Catatan**: token salah atau port keluar 7844 diblokir |
| `secret salah` di antrean | **Jalur masuk > Kode Worker**, lalu tempel kodenya di Cloudflare |
| `bukan jawaban server lokal` di antrean | Tunnel mati, Service URL salah, atau token Access ditolak |
| Antrean kosong, email tidak datang | Email Routing aktif? Catch-all mengarah ke `mailto-inbound`? |
| Pengirim mendapat `Address not found` | Alamat tujuan belum terdaftar |
