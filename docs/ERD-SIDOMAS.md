# ERD SIDOMAS — Kondisi Implementasi Saat Ini

Dokumen ini menggambarkan model data **SIDOMAS Batch 4–16** yang sudah diterapkan di kode dan database saat ini (`server/db.js` + migrasi berikutnya). Diagram memakai **Mermaid ER Diagram**, sehingga bisa langsung dirender di GitHub/GitLab atau editor Markdown pendukung Mermaid.

```mermaid
erDiagram
    direction TB

    ROLES ||--o{ ADMIN : "memberi hak akses"
    KATEGORI ||--o{ ORMAS : "mengelompokkan"

    ADMIN ||--o{ ORMAS : "created_by / updated_by"
    ADMIN o|--o{ DOKUMEN_ORMAS : "uploaded_by"
    ADMIN o|--o{ LOG_AKTIVITAS : "mencatat aktivitas"
    ADMIN o|--o{ PENGUMUMAN : "membuat pengumuman"
    ADMIN ||--o{ RESET_TOKENS : "reset password admin"
    ADMIN ||--o{ PUSH_LANGGANAN : "langganan web push"
    ADMIN ||--o{ NOTIFIKASI_BACA : "menandai notifikasi dibaca"

    ORMAS ||--o| AKUN_ORMAS : "akun portal ormas"
    ORMAS ||--o{ DOKUMEN_ORMAS : "berkas resmi / pending"
    ORMAS ||--o{ PERUBAHAN_ORMAS : "usulan perubahan data"
    ORMAS ||--o{ PERUBAHAN_ITEM : "item usulan per kolom/logo"
    PERUBAHAN_ORMAS ||..o{ PERUBAHAN_ITEM : "relasi logis (tanpa FK langsung)"
    ORMAS ||--o{ LAPORAN_TAHUNAN : "laporan per tahun"
    ORMAS ||--o{ RIWAYAT_VERIFIKASI_DOKUMEN : "riwayat keputusan"
    ORMAS o|--o{ CATATAN_ADMIN : "catatan untuk ormas"
    ORMAS o|--o{ NOTIFIKASI : "target notifikasi admin"
    ORMAS ||--o{ NOTIFIKASI_ORMAS : "notifikasi dashboard ormas"
    ORMAS o|--o{ LOG_AKTIVITAS : "subjek aktivitas"
    ORMAS o|--o{ PENGUMUMAN : "pengumuman khusus ormas"
    ORMAS ||--o{ RESET_TOKENS_ORMAS : "reset password portal"

    PENDAFTARAN_ORMAS ||--o{ PENDAFTARAN_DOKUMEN : "berkas pendaftaran"
    PENDAFTARAN_ORMAS ||--o{ PENDAFTARAN_ITEM : "item pemeriksaan"
    PENDAFTARAN_ORMAS ||--o{ PENDAFTARAN_RIWAYAT : "riwayat status"
    PENDAFTARAN_ORMAS o|--o| ORMAS : "disetujui → ormas_id"
    PENDAFTARAN_ORMAS o|--o{ CATATAN_ADMIN : "catatan hasil tinjauan"

    NOTIFIKASI ||--o{ NOTIFIKASI_BACA : "dibaca oleh admin"

    ROLES {
        int id PK
        string nama_role
        string permissions "JSON daftar izin"
    }

    ADMIN {
        int id PK
        int role_id FK
        string nama
        string username
        string email
        string password_hash
        string status_akun
        int must_change
    }

    KATEGORI {
        int id PK
        string nama_kategori
        int status_aktif
        int urutan
    }

    ORMAS {
        int id PK
        string kode_ormas
        string nama_ormas
        int kategori_id FK
        string logo_key
        string status_dokumen
        string status_operasional
        string status_publikasi
        string legal_status
        string cp_bagian
    }

    AKUN_ORMAS {
        int ormas_id PK, FK
        string username
        string password_hash
        int must_change
    }

    DOKUMEN_ORMAS {
        int id PK
        int ormas_id FK
        string jenis_dokumen
        string nama_file
        string storage_key
        int pending
        string status_verifikasi
        string catatan_verifikasi
        int perlu_verifikasi_ulang
    }

    PERUBAHAN_ORMAS {
        int ormas_id PK, FK
        string data "JSON nilai usulan"
        string logo_key
        int remove_logo
        string status_sebelumnya
    }

    PERUBAHAN_ITEM {
        int id PK
        int ormas_id FK
        string item_key
        string tipe
        string label
        string nilai
        string status
        int perlu_verifikasi_ulang
    }

    LAPORAN_TAHUNAN {
        int id PK
        int ormas_id FK
        int tahun
        string status
        string status_tinjauan
        string catatan_admin
        int dokumentasi_pending
    }

    RIWAYAT_VERIFIKASI_DOKUMEN {
        int id PK
        int ormas_id FK
        int dokumen_id "historis, tanpa FK"
        string jenis_dokumen
        string aksi
        string status
        string tipe
    }

    CATATAN_ADMIN {
        int id PK
        int ormas_id FK
        int pendaftaran_id FK
        string sumber
        string kategori
        string judul
        string isi
        string status
        string kunci
    }

    PENDAFTARAN_ORMAS {
        int id PK
        string nama_ormas
        string kategori_nama
        string data "JSON data pendaftaran"
        string status
        string tracking_id
        string catatan
        int ormas_id "nullable, diisi saat ACC"
        string logo_key
        string logo_local_key
    }

    PENDAFTARAN_DOKUMEN {
        int id PK
        int pendaftaran_id FK
        string jenis
        string nama_file
        string storage_key
        string local_key
    }

    PENDAFTARAN_ITEM {
        int id PK
        int pendaftaran_id FK
        string item_key
        string status
        string catatan
    }

    PENDAFTARAN_RIWAYAT {
        int id PK
        int pendaftaran_id FK
        string status
        string label
        string oleh
    }

    NOTIFIKASI {
        int id PK
        string jenis
        string judul
        string pesan
        int ormas_id "nullable"
        string kunci
    }

    NOTIFIKASI_ORMAS {
        int id PK
        int ormas_id FK
        string kategori
        string jenis
        string judul
        string pesan
        int dibaca
    }

    NOTIFIKASI_BACA {
        int notif_id PK, FK
        int admin_id PK, FK
    }

    PENGUMUMAN {
        int id PK
        string judul
        string pesan
        int aktif
        int ormas_id FK
        int created_by FK
    }

    LOG_AKTIVITAS {
        int id PK
        int admin_id "nullable"
        int ormas_id "nullable"
        string jenis_aktivitas
        string ringkasan
        string hasil
    }

    RESET_TOKENS {
        int id PK
        int admin_id FK
        string token_hash
        string expires_at
        int used
    }

    RESET_TOKENS_ORMAS {
        int id PK
        int ormas_id FK
        string token_hash
        string expires_at
        int used
    }

    PUSH_LANGGANAN {
        int id PK
        int admin_id FK
        string endpoint
        string p256dh
        string auth
    }

    TOKEN_DICABUT {
        string jti PK
        int exp
    }

    SETTINGS {
        string key PK
        string value
    }

    WA_TERKIRIM {
        string nomor_hash PK
        int waktu
    }
```

## Legenda kardinalitas Mermaid

| Simbol | Arti |
|---|---|
| `||` | tepat satu |
| `o|` / `|o` | nol atau satu |
| `o{` / `}o` | nol atau banyak |
| `|{` / `}|` | satu atau banyak |
| `..` | relasi logis, bukan foreign key database |

---

## Ringkasan tabel

| Tabel | Fungsi utama |
|---|---|
| `roles`, `admin` | Autentikasi dan hak akses admin/super admin. |
| `settings` | Konfigurasi aplikasi (nama app, batas upload, sesi, katalog, dll.). |
| `kategori` | Kategori bidang ormas. |
| `ormas` | Data resmi ormas yang tampil di katalog. Ini sumber kebenaran setelah ACC/verifikasi admin. |
| `akun_ormas` | Akun login portal untuk tiap ormas. |
| `dokumen_ormas` | Semua berkas ormas: PDF wajib, Legal Standing, AD/ART, Company Profile, logo bukan di sini. `pending=1` berarti belum disetujui. |
| `perubahan_ormas` | Snapshot usulan perubahan data/logo dari portal ormas. Data resmi tetap di `ormas` sampai admin menyetujui item. |
| `perubahan_item` | Representasi satu per satu kolom/logo yang diusulkan ormas, agar admin bisa `Setujui`/`Tolak` per item. |
| `laporan_tahunan` | Laporan kegiatan tahunan per ormas per tahun, lengkap dengan status tinjauan admin. |
| `riwayat_verifikasi_dokumen` | Audit trail keputusan admin per dokumen/kolom. `dokumen_id` sengaja tanpa FK agar riwayat tetap ada saat berkas diganti. |
| `catatan_admin` | Catatan/instruksi admin untuk ormas atau pendaftaran, status `buka`/`selesai`. |
| `pendaftaran_ormas` | Pendaftaran ormas baru dari halaman publik, sebelum menjadi ormas. Menyimpan tracking ID, OTP, batas revisi, dan hasil ACC. |
| `pendaftaran_dokumen` | Berkas yang diunggah saat pendaftaran. `storage_key` bisa `gd:<id>` bila sudah di Drive; `local_key` menyimpan lokasi lokal. |
| `pendaftaran_item` | Status pemeriksaan tiap kolom/berkas pendaftaran oleh admin. |
| `pendaftaran_riwayat` | Riwayat status pendaftaran (`tindaklanjuti`, `dikembalikan`, `disetujui`, `ditolak`, `hangus`). |
| `notifikasi`, `notifikasi_baca` | Notifikasi untuk admin dan penanda sudah dibaca per admin. |
| `notifikasi_ormas` | Notifikasi pada dashboard ormas. |
| `pengumuman` | Pengumuman global atau khusus satu ormas. |
| `log_aktivitas` | Log aktivitas admin/ormas. |
| `reset_tokens`, `reset_tokens_ormas` | Token reset password admin dan portal ormas. |
| `push_langganan` | Langganan Web Push admin. |
| `token_dicabut` | Daftar JWT yang dicabut (logout/ganti password). |
| `wa_terkirim` | Debuplikasi pengiriman WhatsApp berdasarkan hash nomor + waktu. |

---

## Catatan relasi penting

1. **`pendaftaran_ormas.ormas_id` nullable**  
   Diisi hanya saat admin menyetujui pendaftaran. Ormas yang dibuat langsung oleh admin tidak harus punya baris pendaftaran.

2. **`perubahan_ormas` bukan sumber data resmi**  
   Data katalog tetap dibaca dari `ormas`. `perubahan_ormas` hanya snapshot usulan. Setiap kolom/logo menjadi `perubahan_item` agar keputusan admin bersifat independen.

3. **`perubahan_item` ber-relasi langsung ke `ormas`**  
   Tidak ada foreign key langsung ke `perubahan_ormas`. Relasi di diagram bertanda `..` adalah relasi logis berdasarkan `ormas_id` + `item_key`.

4. **Status dokumen memakai dua kolom**  
   - `pending=1`: berkas masih menunggu keputusan admin.  
   - `status_verifikasi`: `menunggu`, `terverifikasi`, `perlu_perbaikan`.  
   Berkas live yang `pending=0` dan `status_verifikasi='terverifikasi'` dianggap **disetujui**.

5. **Penyimpanan berkas**  
   - `storage_key` berawalan `gd:` menandakan file tersimpan di Google Drive.  
   - `local_key` dipakai sebagai fallback/path lokal, terutama pada pendaftaran dan saat Drive gagal.

6. **Riwayat tidak menimpa**  
   Setiap keputusan/admin dan setiap unggahan/perubahan membuat baris riwayat baru. Ini yang dipakai untuk audit dan tampilan “riwayat per item”.

---

## Nilai/status yang sering dipakai

| Kolom | Nilai |
|---|---|
| `ormas.status_dokumen` | `Belum Lengkap`, `Perlu Diverifikasi`, `Lengkap` |
| `ormas.status_operasional` | `Aktif`, `Nonaktif` |
| `ormas.status_publikasi` | `Publik`, `Disembunyikan` |
| `ormas.legal_status` | `ya`, `tidak`, kosong/null |
| `dokumen_ormas.status_verifikasi` | `menunggu`, `terverifikasi`, `perlu_perbaikan` |
| `perubahan_item.status` | `menunggu`, `perlu_perbaikan`, `terverifikasi` |
| `pendaftaran_ormas.status` | `tindaklanjuti`, `dikembalikan`, `disetujui`, `ditolak`, `hangus` |
| `laporan_tahunan.status` | `draft`, `dikirim`, `revisi`, `selesai` |
| `laporan_tahunan.status_tinjauan` | `baru`, `diperbarui`, `dilihat`, `selesai` |
| `catatan_admin.status` | `buka`, `selesai` |
| `notifikasi_ormas.kategori` | `Information`, `Warning`, `Required Action` |

---

## Cara melihat diagram

- GitHub/GitLab: buka file Markdown ini, diagram Mermaid otomatis dirender.
- VS Code: pasang ekstensi **Markdown Preview Mermaid Support**.
- Jika ingin diekspor ke PNG/SVG, gunakan `mermaid-cli`:

```bash
npx @mermaid-js/mermaid-cli docs/ERD-SIDOMAS.md -o docs/ERD-SIDOMAS.svg
```
