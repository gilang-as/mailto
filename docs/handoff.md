# Status proyek dan serah terima

Untuk siapa pun yang melanjutkan pekerjaan ini. Aturan kerja ada di [AGENTS.md](../AGENTS.md). Jangan tulis domain, alamat, atau ID
akun yang asli di sini; tempatnya di `HANDOFF.local.md`.

Terakhir diperbarui: 1 Januari 2027, di atas commit `da0c2d6`.

## Tahapan

| Tahap | Isi | Status |
|---|---|---|
| 0 | Worker, antrean, server, inbox, anti spam, batas harian, tema, PWA | Selesai |
| 1 | Multi-user: wizard admin, login, undangan, hak akses per alamat, tolak alamat tidak terdaftar | Selesai |
| - | Panduan Cloudflare langkah demi langkah di Pengaturan, dengan ilustrasi bergerak | Selesai |
| 2 | Akun seperti workspace: login dengan email utama, password sementara, tiga peran, catatan aktivitas | Selesai |
| 3 | Tunnel dan akun Cloudflare dari UI tanpa mengedit `config.toml`, Pengaturan baru dengan Ringkasan | Selesai |
| 3b | Rancang ulang UI: Workspace bersarang dan Peta, alur Hubungkan domain, tambah orang dengan email otomatis, menu pohon, ⌘K | Selesai |
| 4 | Verifikasi dua langkah, inbox lewat HTTPS publik | Selesai |
| 5 | Tag dan filter otomatis (skema versi 7), satu pencarian, tombol Status, menu lega | Selesai |
| 5 | `install.sh` untuk VM tanpa Docker | Belum dimulai |
| Pilihan | Pemasangan Cloudflare otomatis | Bisa dibuat, tidak diprioritaskan |

Rancangannya ada di [rancangan-workspace.md](rancangan-workspace.md). Arahnya dari pemilik proyek: Mailto menjadi seperti Google
Workspace, cukup sekali deploy, dan selebihnya lewat UI. Rincian dan urutannya masih usulan; **tanyakan dulu sebelum mulai**.

## Keputusan yang sudah diambil

| Keputusan | Alasan |
|---|---|
| Hanya dua service Docker; `cloudflared` jalan sebagai proses di dalam `mailto` | Jumlah tunnel bisa berubah tanpa mengubah Compose |
| Tiap akun Cloudflare punya Worker, R2, dan D1 sendiri, tetapi boleh berbagi satu tunnel | Email Routing hanya bisa memakai Worker di akun yang sama; server membedakan akun dari secret |
| Server Rust, UI React + shadcn/ui, penyimpanan RustFS | Permintaan pemilik proyek |
| Tidak ada pendaftaran; akun dibuat admin, satu akun satu email utama | Permintaan pemilik proyek |
| Super admin boleh login dengan email di luar Mailto | Saat wizard dibuka belum ada domain, dan ia tetap bisa masuk kalau domainnya dihapus |
| Email utama tidak bisa dibagi, email tambahan bisa | Email utama adalah identitas login |
| Alamat tidak terdaftar ditolak, tetapi ditampung selama server mati | Lebih baik menampung sementara daripada kehilangan email yang sah |
| User tidak bisa mengambil alamat yang sudah punya email; `admin`, `postmaster`, dan sejenisnya khusus admin | Mencegah user membaca email orang lain |
| Blokir dari super admin berlaku global di Worker; dari yang lain hanya ke Spam miliknya | Satu orang tidak boleh memblokir untuk semua orang |
| Cloudflare disiapkan manual lewat [cloudflare-manual.md](cloudflare-manual.md) | Permintaan pemilik proyek; Mailto tidak perlu memegang token yang bisa mengubah DNS |
| Kunci enkripsi token tunnel diturunkan dari kunci S3 | Sudah ada di luar `data/`, jadi instalasi lama tidak perlu mengubah apa pun. Kalau kunci S3 diganti, token ditempel ulang |
| Secret akun lama berlaku sampai yang baru dipakai | `TARGETS` diganti manual, jadi selalu ada jeda |
| Pengaturan memakai kata sehari-hari dan dimulai dari Ringkasan | Permintaan pemilik proyek: mudah dipahami orang awam |
| Satu halaman Workspace (akun > domain > alamat > orang), bukan halaman tunnel, domain, dan alamat terpisah | Permintaan pemilik proyek; satu akun Cloudflare memang berisi banyak domain |
| Akun sebuah domain mengikuti Worker yang terakhir menghubungi server untuk domain itu | Domain lama terhubung sendiri, dan pilihan yang salah betul sendiri |
| Nama email diusulkan dari nama orang, alamat dibuat saat akun disimpan | Permintaan pemilik proyek; cara yang sama dipakai Google Workspace |
| Alamat inbox di internet diisi di Mailto, bukan di `config.toml` | Cukup sekali deploy; selama kosong, alamat asing dijawab 403 walaupun route Cloudflare-nya sudah ada |
| Dua langkah wajib untuk admin dari internet, pilihan untuk yang lain | Akun admin bisa mengubah semuanya; dari jaringan sendiri tidak dipaksa supaya tidak ada yang terkunci |
| Link undangan dan password sementara tidak mematikan dua langkah | Mematikannya tindakan terpisah yang tercatat di Aktivitas |
| README utama bahasa Inggris, versi Indonesia di `README.id.md` | Permintaan pemilik proyek, untuk open source. Panduan di `docs/` tetap bahasa Indonesia |
| UI dua bahasa, ikut bahasa browser dan bisa diganti | Permintaan pemilik proyek. Diterjemahkan di web saja, jadi server dan Worker tidak berubah |
| Akun saya terpisah dari Kelola workspace | Permintaan pemilik proyek. Akun saya untuk semua orang, dibuka dari profil di kiri bawah; daftar blokir pribadi ada di sana, blokir untuk semua ada di Kelola workspace |
| Alamat halaman berbahasa Inggris (`#/people`) | Permintaan pemilik proyek. Alamat lama dan link `#undangan=` tetap dikenali |
| Tag bertingkat, paling dalam tiga | Induk menampilkan email semua tag di bawahnya. Nama tag tetap unik per orang, karena di daftar email hanya namanya yang tampil |
| Tag milik tiap orang, bukan milik alamat | Satu alamat bisa dibaca beberapa orang dengan cara mengelompokkan yang berbeda. Filter yang gagal hanya dicatat di log, emailnya tetap tersimpan |
| Halaman depan khusus email, satu pencarian di atas | Permintaan pemilik proyek. Tombol Baru hanya di Kelola workspace; masalah tampil di tombol Status, bukan di beranda |
| Tema = satu mode dan satu warna | Permintaan pemilik proyek; pilihan lama dipindahkan otomatis di `theme.js` |
| Lisensi MIT | Dipilih pemilik proyek, 1 Januari 2027 |
| Tidak ada service worker di PWA | Email tidak disimpan di browser |

## Belum selesai atau belum dibuktikan

- Penolakan alamat tidak terdaftar sudah dites di kode dan lewat `/check`, tetapi belum dengan email sungguhan lewat Cloudflare.
- Tes browser dijalankan dengan skrip sementara yang tidak ada di repo. Tes akun dan peran lewat HTTP ada di `tests/`.
- Panduan Cloudflare disusun dari dokumentasi resmi, belum dicocokkan dengan dashboard sungguhan langkah demi langkah.
- **Tes jalur** sudah dites untuk alamat yang salah. Hasil berhasil baru bisa dibuktikan di instalasi dengan tunnel sungguhan.
- Mengubah tunnel atau peran belum meminta password lagi.
- **Buka dari internet** dites dengan header Cloudflare tiruan, belum lewat Cloudflare sungguhan.
- Belum ada CI.
- Satu error lint lama di `web/src/hooks/use-mobile.ts`.
- Sebelum repo dibuat publik: nyalakan *private vulnerability reporting* di GitHub, dan putuskan email penulis di riwayat commit.
