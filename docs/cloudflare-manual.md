# Menghubungkan akun Cloudflare lewat dashboard

Tanpa Wrangler dan tanpa terminal di sisi Cloudflare. Ulangi **bagian B** untuk tiap akun Cloudflare, dan **bagian C** untuk tiap domain.
Panduan yang sama, dengan gambar bergerak dan teks siap salin, ada di Mailto: **Hubungkan domain**.
Nama menu dicocokkan dengan dokumentasi Cloudflare per 1 Januari 2027.

| Bagian | Dilakukan | Hasil |
|---|---|---|
| A. Tunnel | Sekali saja, di satu akun | Jalan dari Cloudflare ke servermu |
| B. Akun | Sekali per akun | R2, D1, dan Worker |
| C. Domain | Sekali per domain | Email domain itu masuk ke Mailto |

Ganti `domainku.com` dengan domainmu. Mailto harus sudah jalan; kalau belum, ikuti [pasang-di-server.md](pasang-di-server.md) sampai
langkah 3.

## A. Tunnel (sekali saja)

Semua akun boleh memakai tunnel yang sama. Lewati bagian ini kalau tunnelnya sudah ada.

1. **Networking > Tunnels > Create Tunnel**, beri nama, lalu buat.
2. Muncul perintah pemasangan berisi token panjang (`eyJ...`). **Salin perintahnya**, tetapi jangan dijalankan. Tempel di Mailto:
   **Hubungkan domain**, langkah **Tempel di Mailto**.
3. Buka tunnel itu, tab **Routes > Add route > Published application**:
   - Subdomain `mail-in`, domain `domainku.com`. Pakai satu tingkat saja; `a.b.domainku.com` butuh sertifikat berbayar.
   - Service URL: `http://127.0.0.1:8787`. **Jangan 8788**, karena itu inbox-mu.
4. Di Mailto, langkah **Arahkan hostname ke Mailto**, isi alamatnya (`mail-in.domainku.com`), lalu klik **Tes jalur**.

**Periksa:** hasil tesnya harus berhasil. Cara lain: buka `https://mail-in.domainku.com/health`, harus tampil `{"ok":true}`.

## B. Akun Cloudflare

Pastikan akun yang benar sedang terbuka di pojok kiri atas dashboard.

### B1. Secret untuk akun ini

Tiap akun punya secret sendiri. Di Mailto, klik **Hubungkan domain**, pilih **Akun lain**, dan beri nama. Mailto menampilkan isi
`TARGETS` yang siap ditempel di langkah B4. Teks itu hanya tampil sekali; kalau terlewat, pilih **Buat secret baru** dari menu akunnya.

### B2. R2, penampung sementara

1. **Storage & databases > R2 > Overview**. Kalau diminta, selesaikan checkout. R2 butuh kartu, tetapi punya kuota gratis bulanan.
2. **Create bucket**, nama `mailto-pending`. Biarkan pengaturan lain.

Jangan aktifkan akses publik untuk bucket ini.

### B3. D1, antrean

1. **Storage & databases > D1 SQL database > Create Database**, nama `mailto-queue`.
2. Buka database itu, tab **Console**.
3. Tempel seluruh isi [`worker/manual/d1.sql`](../worker/manual/d1.sql), lalu **Execute**. Cukup sekali.

**Periksa:** di tab **Tables** ada `queue`, `usage`, `counters`, dan `blocks`.

### B4. Worker

1. **Workers & Pages > Create application > Start with Hello World! > Get started**, nama `mailto-inbound`, lalu **Deploy**.
2. Tab **Bindings > Add binding**. Nama harus persis, huruf besar semua:

   | Jenis | Variable name | Pilih |
   |---|---|---|
   | R2 bucket | `BUCKET` | `mailto-pending` |
   | D1 database | `DB` | `mailto-queue` |

3. **Settings > Variables and Secrets > Add**, jenis **Secret**, nama `TARGETS`, isinya teks dari B1, lalu **Deploy**. Bentuknya seperti ini:

   ```json
   [{"url":"https://mail-in.domainku.com/ingest","secret":"SECRET_DARI_B1"}]
   ```

   Kalau hostname tunnel dikunci dengan Access, tambahkan `"accessClientId":"..."` dan `"accessClientSecret":"..."` di dalam kurung kurawal.
4. **Edit code**. Hapus seluruh isinya, tempel seluruh isi [`worker/manual/worker.js`](../worker/manual/worker.js), lalu **Deploy**.
5. **Settings > Triggers > Cron Triggers**, tambahkan dua jadwal. Paket gratis mengizinkan 5 per akun:

   ```
   * * * * *
   17 * * * *
   ```

6. **Settings > Domains & Routes**, matikan `workers.dev`. Worker ini hanya menerima email, tidak perlu alamat web.

Batas harian dan ukuran sudah punya nilai bawaan. Untuk mengubahnya, tambahkan variable biasa dengan nama dari tabel **Batas** di
[README](../README.md#pemeliharaan).

## C. Domain

Domain harus sudah aktif di akun yang sama dengan Worker-nya.

> **Cek dulu:** kalau domain ini masih menerima email lewat layanan lain (Google Workspace, Zoho, cPanel), langkah ini memindahkan
> email masuknya ke Mailto. Record untuk *mengirim*, misalnya Resend di subdomain, jangan dihapus.

1. Di Mailto, klik **Hubungkan domain**, lalu tambahkan orang dan alamat yang dipakai. **Lakukan ini lebih dulu**, karena alamat yang belum terdaftar ditolak.
2. **Compute > Email Service > Email Routing > Onboard Domain**, pilih domainnya, periksa record DNS yang akan ditambahkan, lalu **Done**.
3. Buka domain itu, tab **Routing Rules**. Aktifkan **Catch-all rule**, Action **Send to a Worker**, pilih `mailto-inbound`, lalu **Save**.
4. Kalau ada aturan alamat khusus yang lama, hapus atau arahkan juga ke Worker. Aturan khusus didahulukan dari catch-all.

**Periksa**, dengan mengirim dari email lain, misalnya Gmail:

- Ke alamat terdaftar: masuk ke Mailto dalam beberapa detik.
- Ke alamat asal-asalan: pengirim mendapat balasan gagal `Address not found`.

Catch-all hanya berlaku untuk domain utama, bukan subdomain.

## Kalau email tidak masuk

Lihat **antrean** di D1 > `mailto-queue` > Console:

```sql
SELECT rcpt_to, attempts, last_error FROM queue;
```

| Yang terlihat | Artinya |
|---|---|
| `secret salah` | `TARGETS` berisi secret yang salah. Buat secret baru di Workspace, lalu isi ulang `TARGETS` |
| `bukan jawaban server lokal` | Tunnel mati, Service URL salah, atau ditolak Access |
| `TARGETS` disebut di error | JSON salah ketik, atau URL tidak diawali `https://` |
| Antrean kosong, email tidak ada | Email tidak sampai ke Worker: periksa catch-all, lalu tab **Logs** di Worker |
| Pengirim mendapat `Address not found` | Alamatnya belum didaftarkan di **Workspace** |

Email yang tertahan di antrean tidak hilang. Setelah penyebabnya dibetulkan, email masuk sendiri dalam beberapa menit.

## Memperbarui Worker

Perbarui server dulu, baru Worker. Ulangi B4 langkah 4 dengan `worker.js` yang baru, di **setiap** akun. Kalau ada file baru di
`worker/migrations/`, jalankan hanya isi file itu di Console D1, bukan seluruh `d1.sql`.

## Melepas domain atau akun

1. Di Email Routing, matikan catch-all atau pilih **Settings > Disable Email Routing**. Arahkan MX ke layanan lain kalau emailnya masih dipakai.
2. Tunggu sampai antrean di D1 kosong.
3. Baru hapus Worker, bucket, database, dan akun itu di **Workspace**.

## D. Buka inbox dari internet (pilihan)

Panduan yang sama ada di Mailto: **Buka dari internet**.

1. Nyalakan verifikasi dua langkah di **Akun saya > Keamanan**.
2. Di **Buka dari internet**, isi alamat inbox, misalnya `inbox.domainku.com`. Harus berbeda dari alamat jalur email.
3. Di Cloudflare, buka tunnel yang dipakai Mailto, tab **Routes > Add route > Published application**:
   - Subdomain `inbox`, domain `domainku.com`.
   - Service URL: `http://127.0.0.1:8788`. Route email yang menuju 8787 jangan diubah.
4. Kembali ke Mailto, klik **Tes alamat**.

Untuk menutupnya lagi, klik **Tutup** di Mailto, lalu hapus route itu di Cloudflare.
