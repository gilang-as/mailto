# Memasang Mailto di server

Panduan untuk server Ubuntu/Debian. Ganti `user@server` dan `domainku.com` dengan milikmu.

| Mesin | Yang berjalan / dipasang |
|---|---|
| **Server** | Docker saja. Isinya: RustFS, `mailto-server`, dan `cloudflared` |
| **Komputermu** | Bun, untuk deploy Worker dan setup domain |
| **Cloudflare** | Email Routing, Worker, R2, D1, Tunnel |

Server tidak perlu IP publik atau port masuk yang terbuka. `cloudflared` hanya butuh koneksi **keluar** ke port 7844.

## 1. Siapkan server

Pasang Docker: <https://docs.docker.com/engine/install/>. Lalu:

```sh
sudo apt-get install -y git openssl
sudo mkdir -p /opt/mailto && sudo chown "$USER" /opt/mailto
```

## 2. Ambil kode

Di server:

```sh
git clone https://github.com/gilang-as/mailto.git /opt/mailto
```

Di komputermu, untuk langkah 6 dan 7:

```sh
git clone https://github.com/gilang-as/mailto.git
```

## 3. Jalankan di server

```sh
cd /opt/mailto
./scripts/init.sh                  # membuat .env dan config.toml dengan kunci acak
docker compose up -d --build       # beberapa menit pada build pertama
docker compose logs mailto
```

Log harus memuat `penyimpanan S3 siap`. Semua layanan hidup lagi sendiri setelah reboot.

## 4. Buat tunnel

Di dashboard Cloudflare:

1. **Networking > Tunnels > Create a tunnel**, beri nama, lalu **Create Tunnel**.
2. Muncul perintah instalasi berisi token panjang (`eyJ...`). **Salin perintahnya, tetapi jangan dijalankan**,
   karena `mailto-server` yang menjalankan `cloudflared`.
3. Buka tunnel itu, tab **Routes > Add route > Published application**:
   - Subdomain `mail-in`, domain `domainku.com`
   - Service URL: `http://127.0.0.1:8787`

> Jangan arahkan alamat ini ke port **8788**. Itu inbox-mu, yang punya alamat sendiri (langkah 8).

Tempel perintah tadi di Mailto: buka inbox dan buat super admin (langkah 8), lalu **Hubungkan domain**. Isi
alamatnya dengan `mail-in.domainku.com`, lalu klik **Tes jalur**. Tidak perlu mulai ulang.

Untuk tunnel cadangan, ulangi dengan subdomain lain (misalnya `mail-in-2`) dan tambahkan sebagai jalur kedua.

## 5. Kunci tunnel dengan Access (disarankan)

Tanpa langkah ini endpoint tetap dilindungi secret. Access menambah lapisan supaya permintaan asing ditolak di Cloudflare.

1. **Zero Trust > Access controls > Service credentials > Service Tokens > Create Service Token**.
   Simpan Client ID dan Client Secret; secret hanya tampil sekali. **Catat masa berlakunya**: kalau habis,
   email menumpuk di Cloudflare sampai token diganti.
2. **Access controls > Applications > Create new application > Self-hosted and private**, isi `mail-in.domainku.com`.
3. Tambahkan policy dengan action **Service Auth** yang mengizinkan service token tadi.

Setelah ini `curl .../health` tanpa token memang akan ditolak.

## 6. Deploy Worker dari komputermu

Tanpa Wrangler: ikuti bagian B dan C di [cloudflare-manual.md](cloudflare-manual.md), lalu lanjut ke langkah 8.

```sh
cd mailto/worker && bun install
cp wrangler.example.jsonc wrangler.jsonc
bunx wrangler login
bunx wrangler r2 bucket create mailto-pending
bunx wrangler d1 create mailto-queue            # salin database_id ke worker/wrangler.jsonc
bunx wrangler d1 migrations apply mailto-queue --remote
bunx wrangler deploy
bunx wrangler secret put TARGETS                # tempel JSON satu baris di bawah
```

```json
[{"url":"https://mail-in.domainku.com/ingest","secret":"SECRET","accessClientId":"ID","accessClientSecret":"SECRET_ACCESS"}]
```

- Baris ini disusunkan Mailto di panduan **Hubungkan domain**.
- `accessClientId` dan `accessClientSecret`: hapus keduanya kalau langkah 5 dilewati.
- Akun Cloudflare lain: lihat **Akun Cloudflare lain** di [README](../README.md).
- Tunnel cadangan: tambahkan objek kedua ke dalam daftar. Urutannya menentukan prioritas.

## 7. Coba satu domain dulu

Buat API token di dashboard dengan izin zone: Zone Read, DNS Edit, Zone Settings Edit, Email Routing Rules Edit.
Kalau skrip menjawab error izin, cocokkan lagi izin ini, karena nama di dashboard bisa sedikit berbeda.

Dari folder `mailto`:

```sh
export CLOUDFLARE_API_TOKEN=...
bun scripts/setup-domains.ts domain-percobaan.com            # rencana saja
bun scripts/setup-domains.ts domain-percobaan.com --apply    # MX domain ini pindah ke Cloudflare
```

Daftarkan satu alamat di **Workspace** (langkah 8), kirim email ke sana, lalu uji penyimpanan sementaranya:

1. `docker compose stop mailto` di server, lalu kirim email lagi.
2. Email terlihat menunggu di Cloudflare (jalankan dari folder `worker`):
   `bunx wrangler d1 execute mailto-queue --remote --command "SELECT rcpt_to, attempts, last_error FROM queue"`
3. `docker compose start mailto`. Dalam satu atau dua menit email masuk dan antrean kosong.

Kalau berhasil, pasang ke domain lain, atau semuanya dengan `--all`.

## 8. Membuka inbox

Lewat SSH dari komputermu, lalu buka <http://localhost:8788>. Pertama kali, buat super admin dengan kode
dari `cat /opt/mailto/data/setup-code.txt`, lalu daftarkan domain dan alamat emailmu di **Workspace**. Lakukan ini
sebelum email sungguhan diarahkan ke sini: setelah admin dibuat, email ke alamat yang belum terdaftar ditolak.

Akun lain dibuat dari **Orang**. Link undangannya memakai alamat yang sedang kamu buka, jadi kalau kamu membukanya lewat
`localhost`, link itu hanya bisa dipakai di komputer yang tersambung lewat SSH ke server.

```sh
ssh -N -L 8788:127.0.0.1:8788 user@server
```

Supaya bisa dibuka dari mana saja, pakai menu **Buka dari internet** di Mailto. Langkah Cloudflare-nya juga ada di
[cloudflare-manual.md](cloudflare-manual.md), bagian D.

Atau dari jaringan lokal: di `compose.yml` ubah `"127.0.0.1:8788:8788"` menjadi `"8788:8788"`, lalu isi alamat server
di `config.toml` dan jalankan `docker compose up -d && docker compose restart mailto`. Koneksinya HTTP tanpa enkripsi,
jadi hanya untuk jaringan yang dipercaya:

```toml
allowed_hosts = ["192.168.1.10"] # di bagian [ui]: alamat yang diketik di browser, tanpa port
```

Konsol RustFS: <http://localhost:9001/rustfs/console/>, juga lewat SSH (teruskan port 9001 dan 9000), login dengan kunci di `.env`. Jangan hapus file di bucket `mailto` dari sana.

## Perawatan

**Update:** server dulu, baru Worker. Di server, `cd /opt/mailto && git pull && docker compose up -d --build`. Kalau Worker berubah, di komputermu
`git pull`, samakan `wrangler.jsonc` dengan contohnya, lalu dari folder `worker`:
`bunx wrangler d1 migrations apply mailto-queue --remote && bunx wrangler deploy`

**Backup:** selama berhenti, email baru menunggu di Cloudflare.

```sh
cd /opt/mailto
docker compose stop
sudo tar czf ~/mailto-backup.tgz data .env config.toml -C "$(docker volume inspect -f '{{.Mountpoint}}' mailto_rustfs_data)/.." _data
docker compose start
```

Backup ini berisi semua email dan kunci, jadi simpan di tempat aman. **`docker compose down -v` menghapus semua email.**

## Kalau ada masalah

| Gejala | Periksa |
|---|---|
| `penyimpanan S3 belum siap` | `docker compose ps` dan `docker compose logs rustfs` |
| Jalur terputus | **Ringkasan**, atau `docker compose logs mailto`: token salah atau port keluar 7844 diblokir |
| `secret salah` di antrean | Buat secret baru di **Workspace**, lalu isi ulang `TARGETS` |
| `bukan jawaban server lokal` di antrean | Tunnel mati, Service URL salah, atau token Access ditolak/kedaluwarsa |
| Antrean kosong, email tidak datang | Email Routing aktif? Catch-all mengarah ke `mailto-inbound`? |
| Pengirim mendapat `Address not found` | Alamat tujuan belum terdaftar di **Workspace** |
| `Host tidak diizinkan` | Tambahkan nama host ke `ui.allowed_hosts` |
