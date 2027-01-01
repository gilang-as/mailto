# Status proyek dan serah terima

Untuk siapa pun yang melanjutkan pekerjaan ini. Aturan kerja ada di [AGENTS.md](../AGENTS.md). Jangan tulis domain, alamat, atau ID
akun yang asli di sini; tempatnya di `HANDOFF.local.md`.

Terakhir diperbarui: 1 Januari 2027, di atas commit `4911a04`.

## Tahapan

| Tahap | Isi | Status |
|---|---|---|
| 0 | Worker, antrean, server, inbox, anti spam, batas harian, tema, PWA | Selesai |
| 1 | Multi-user: wizard admin, login, undangan, hak akses per alamat, tolak alamat tidak terdaftar | Selesai |
| 2 | Atur tunnel dan akun Cloudflare dari Console | Belum dimulai |
| 3 | Siapkan akun Cloudflare otomatis lewat token API | Belum dimulai |
| 4 | `install.sh` untuk VM tanpa Docker | Belum dimulai |

Pemilik proyek sudah setuju dengan urutan ini, tetapi belum meminta tahap 2 dimulai. Tanyakan dulu.

### Tahap 2: tunnel dan akun dari Console

Tujuannya: menambah tunnel atau akun tanpa mengedit `config.toml` dan tanpa restart.

- `[[tunnels]]` dan `[[sources]]` pindah ke SQLite (skema versi 3). Isi `config.toml` yang lama diimpor otomatis.
- `tunnel.rs` sekarang menerima daftar tetap saat start dan status disimpan menurut indeks. Perlu bisa menambah, menghentikan, dan
  mengganti token satu tunnel tanpa mengganggu yang lain.
- `ingest.rs` membaca `sources` dari `Vec` tetap. Perlu membaca daftar yang bisa berubah selagi jalan.
- Secret source dibuat server dan ditampilkan sekali, bersama isi `TARGETS` yang siap disalin.
- Inbox bisa dibuka lewat alamat HTTPS publik. Port ingest dan UI harus tetap terpisah.
- Belum diputuskan: cara menyimpan token tunnel di database (enkripsi dan letak kuncinya).

### Tahap 3: otomatisasi Cloudflare

- Admin memasukkan token API per akun, disimpan terenkripsi. Mailto membuat tunnel, R2, D1, Worker, `TARGETS`, dan routing.
- Cara manual tetap ada. `scripts/setup-domains.ts` sudah berisi logika routing dan pengaman MX yang bisa ditiru.

### Tahap 4: VM

- `install.sh` memasang binary, RustFS, dan `cloudflared` sebagai service systemd, lalu berhenti di wizard admin seperti versi Docker.

## Keputusan yang sudah diambil

| Keputusan | Alasan |
|---|---|
| Hanya dua service Docker; `cloudflared` jalan sebagai proses di dalam `mailto` | Jumlah tunnel bisa berubah tanpa mengubah Compose |
| Tiap akun Cloudflare punya Worker, R2, dan D1 sendiri, tetapi boleh berbagi satu tunnel | Email Routing hanya bisa memakai Worker di akun yang sama; server membedakan akun dari secret |
| Server Rust, UI React + shadcn/ui, penyimpanan RustFS | Permintaan pemilik proyek |
| Tidak ada pendaftaran, hanya undangan | Permintaan pemilik proyek |
| Alamat tidak terdaftar ditolak, tetapi ditampung selama server mati | Lebih baik menampung sementara daripada kehilangan email yang sah |
| User tidak bisa mengambil alamat yang sudah punya email; `admin`, `postmaster`, dan sejenisnya khusus admin | Mencegah user membaca email orang lain |
| Blokir dari admin berlaku global di Worker; dari user hanya ke Spam miliknya | Satu user tidak boleh memblokir untuk semua orang |
| Tidak ada service worker di PWA | Email tidak disimpan di browser |

## Belum selesai atau belum dibuktikan

- Penolakan alamat tidak terdaftar sudah dites di kode dan lewat `/check`, tetapi belum dengan email sungguhan lewat Cloudflare.
- Tes API multi-user dan tes browser dulu dijalankan dengan skrip sementara yang sudah tidak ada. Repo hanya berisi unit test, jadi
  perubahan pada hak akses butuh tes baru.
- Belum ada CI.
- Satu error lint lama di `web/src/hooks/use-mobile.ts`.
- Sebelum repo dibuat publik: pilih lisensi (MIT atau AGPL-3.0), README bahasa Inggris, dan email penulis di riwayat commit.
