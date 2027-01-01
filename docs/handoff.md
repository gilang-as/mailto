# Status proyek dan serah terima

Untuk siapa pun yang melanjutkan pekerjaan ini. Aturan kerja ada di [AGENTS.md](../AGENTS.md). Jangan tulis domain, alamat, atau ID
akun yang asli di sini; tempatnya di `HANDOFF.local.md`.

Terakhir diperbarui: 1 Januari 2027, di atas commit `9d7aa1b`.

## Tahapan

| Tahap | Isi | Status |
|---|---|---|
| 0 | Worker, antrean, server, inbox, anti spam, batas harian, tema, PWA | Selesai |
| 1 | Multi-user: wizard admin, login, undangan, hak akses per alamat, tolak alamat tidak terdaftar | Selesai |
| - | Panduan Cloudflare langkah demi langkah di Console, dengan ilustrasi bergerak | Selesai di branch `panduan-cloudflare`, belum dipasang |
| 2 | Akun seperti workspace: login dengan email utama, password sementara, tiga peran, catatan aktivitas | Belum dimulai |
| 3 | Tunnel dan akun Cloudflare dari Console, tanpa mengedit `config.toml` | Belum dimulai |
| 4 | Verifikasi dua langkah, inbox lewat HTTPS publik | Belum dimulai |
| 5 | `install.sh` untuk VM tanpa Docker | Belum dimulai |
| Pilihan | Pemasangan Cloudflare otomatis | Bisa dibuat, tidak diprioritaskan |

Rancangan tahap 2 sampai 5 ada di [rancangan-workspace.md](rancangan-workspace.md). Arahnya dari pemilik proyek: Mailto menjadi seperti Google
Workspace, cukup sekali deploy, dan selebihnya lewat UI. Rincian dan urutannya masih usulan; **tanyakan dulu sebelum mulai**.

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
| Cloudflare disiapkan manual lewat [cloudflare-manual.md](cloudflare-manual.md) | Permintaan pemilik proyek; Mailto tidak perlu memegang token yang bisa mengubah DNS |
| Tidak ada service worker di PWA | Email tidak disimpan di browser |

## Belum selesai atau belum dibuktikan

- Penolakan alamat tidak terdaftar sudah dites di kode dan lewat `/check`, tetapi belum dengan email sungguhan lewat Cloudflare.
- Tes API multi-user dan tes browser dulu dijalankan dengan skrip sementara yang sudah tidak ada. Repo hanya berisi unit test, jadi
  perubahan pada hak akses butuh tes baru.
- `scripts/setup-domains.ts` memakai endpoint `email/routing/enable` yang sudah tidak ada di referensi API Cloudflare. Ganti ke
  `email/routing/dns` dan coba sebelum dipakai.
- Panduan Cloudflare disusun dari dokumentasi resmi, belum dicocokkan dengan dashboard sungguhan langkah demi langkah.
- Belum ada CI.
- Satu error lint lama di `web/src/hooks/use-mobile.ts`.
- Sebelum repo dibuat publik: pilih lisensi (MIT atau AGPL-3.0), README bahasa Inggris, dan email penulis di riwayat commit.
